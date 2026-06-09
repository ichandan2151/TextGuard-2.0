"""
TextGuard 2.0 — Modal deployment
Run:  python3 -m modal deploy serve.py
"""

import modal
from fastapi import Request

app = modal.App("textguard")

volume = modal.Volume.from_name("textguard-weights", create_if_missing=True)
WEIGHTS_DIR = "/weights"

image = (
    modal.Image.debian_slim(python_version="3.11")
    .pip_install(
        "torch==2.3.1",
        "transformers==4.41.2",
        "PyMuPDF==1.24.5",
        "numpy",
        "fastapi",
    )
    .add_local_file("model.py", "/app/model.py")
)


@app.cls(
    image=image,
    gpu="T4",
    volumes={WEIGHTS_DIR: volume},
    scaledown_window=300,
)
class TextGuardModel:

    @modal.enter()
    def load(self):
        import sys
        import torch
        from transformers import AutoTokenizer, AutoModelForSequenceClassification

        sys.path.insert(0, "/app")
        from model import HierarchicalAttentionNetwork

        self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

        # HAN-CE — document-level risk classifier
        self.tokenizer = AutoTokenizer.from_pretrained(f"{WEIGHTS_DIR}/tokenizer")
        self.han = HierarchicalAttentionNetwork(num_labels=2)
        self.han.load_state_dict(
            torch.load(f"{WEIGHTS_DIR}/han_ce_weights.pt", map_location=self.device)
        )
        self.han.to(self.device)
        self.han.eval()

        # We reuse the fine-tuned HAN's chunk_encoder and classifier weights
        # directly for sentence-level scoring, ensuring consistency and performance.

        print("Models ready.")

    @modal.method()
    def predict(self, pdf_bytes: bytes) -> dict:
        import base64
        import fitz
        import torch
        import torch.nn.functional as F

        MAX_CHUNKS = 10
        MAX_SEQ_LEN = 128
        MIN_CHUNK_WORDS = 5
        MIN_SENT_LEN = 30
        RISK_THRESHOLD = 0.85

        # ── 1. Extract chunks ──────────────────────────────────────────────
        doc = fitz.open(stream=pdf_bytes, filetype="pdf")
        chunks = []
        for page in doc:
            for block in page.get_text("blocks"):
                if block[6] != 0:
                    continue
                text = block[4].strip().replace("\n", " ")
                if len(text.split()) > MIN_CHUNK_WORDS:
                    chunks.append(text)

        if not chunks:
            return {"error": "No readable text found in PDF."}

        # ── 2. HAN document-level inference ───────────────────────────────
        doc_chunks = chunks[:MAX_CHUNKS]
        doc_chunks += [""] * (MAX_CHUNKS - len(doc_chunks))

        encodings = self.tokenizer(
            doc_chunks,
            padding="max_length",
            truncation=True,
            max_length=MAX_SEQ_LEN,
            return_tensors="pt",
        )
        input_ids = encodings["input_ids"].unsqueeze(0).to(self.device)
        attention_mask = encodings["attention_mask"].unsqueeze(0).to(self.device)

        with torch.no_grad():
            logits, attn_weights = self.han(input_ids, attention_mask)
            probs = F.softmax(logits, dim=1).squeeze()
            pred_class = torch.argmax(logits, dim=1).item()
            risk_prob = probs[1].item()

        attn_flat = attn_weights.squeeze().cpu().tolist()
        top_idx = int(attn_weights.squeeze().cpu().argmax())

        # ── 3. Sentence-level scoring + PDF annotation ────────────────────
        doc_annot = fitz.open(stream=pdf_bytes, filetype="pdf")
        risk_sentences = []
        risk_count = 0

        for page in doc_annot:
            blocks = page.get_text("blocks")
            for block in blocks:
                if block[6] != 0:
                    continue
                block_text = block[4].strip()
                # Split into sentences naively on ". "
                raw_sents = [s.strip() for s in block_text.replace("\n", " ").split(". ") if len(s.strip()) > MIN_SENT_LEN]

                for sent in raw_sents:
                    # Skip metadata/header lines (e.g., bullet points and key-value headers)
                    if sent.startswith(("▪", "•", "-")):
                        continue
                    first_colon = sent.find(":")
                    if 0 < first_colon < 25:
                        continue

                    enc = self.tokenizer(
                        sent,
                        return_tensors="pt",
                        padding=True,
                        truncation=True,
                        max_length=MAX_SEQ_LEN,
                    )
                    enc = {k: v.to(self.device) for k, v in enc.items() if k != "token_type_ids"}

                    with torch.no_grad():
                        outputs = self.han.chunk_encoder(**enc)
                        cls_emb = outputs.last_hidden_state[:, 0, :]
                        logits = self.han.classifier(cls_emb)
                        sp = F.softmax(logits, dim=-1)
                        sent_risk = sp[0][1].item()

                    if sent_risk > RISK_THRESHOLD:
                        risk_count += 1
                        risk_sentences.append({
                            "text": sent[:200],
                            "risk_probability": round(sent_risk, 4),
                        })
                        # Highlight in PDF
                        hits = page.search_for(sent[:80])
                        for inst in hits:
                            highlight = page.add_highlight_annot(inst)
                            highlight.set_colors(stroke=(1, 0.2, 0.1))
                            highlight.update()

        # Save annotated PDF → base64
        annotated_bytes = doc_annot.tobytes()
        annotated_b64 = base64.b64encode(annotated_bytes).decode("utf-8")

        return {
            "risk_label": int(pred_class),
            "risk_label_str": "Risk" if pred_class == 1 else "No Risk",
            "risk_probability": round(risk_prob, 4),
            "attention_weights": attn_flat,
            "top_chunk_index": top_idx,
            "top_chunk_text": doc_chunks[top_idx] if doc_chunks[top_idx].strip() else None,
            "all_chunks": chunks,
            "risk_sentences": risk_sentences,
            "annotated_pdf_b64": annotated_b64,
        }


@app.function(image=image)
@modal.fastapi_endpoint(method="POST")
async def classify(request: Request) -> dict:
    body = await request.body()
    return TextGuardModel().predict.remote(body)
