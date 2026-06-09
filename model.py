"""
TextGuard 2.0 — HAN-CE model architecture.
Extracted from NLP_Pipeline_GoogleStyle.ipynb for standalone use.
"""

import torch
import torch.nn as nn
from transformers import AutoModel

MODEL_NAME = "distilbert-base-uncased"


class DocumentAttentionLayer(nn.Module):
    """Soft-attention layer that aggregates chunk embeddings into a document vector."""

    def __init__(self, hidden_size: int) -> None:
        super().__init__()
        self.attention = nn.Sequential(
            nn.Linear(hidden_size, hidden_size),
            nn.Tanh(),
            nn.Linear(hidden_size, 1, bias=False),
        )

    def forward(
        self, chunk_embeddings: torch.Tensor
    ) -> tuple[torch.Tensor, torch.Tensor]:
        attn_scores = self.attention(chunk_embeddings)          # (B, num_chunks, 1)
        attn_weights = torch.softmax(attn_scores, dim=1)
        doc_embedding = torch.sum(attn_weights * chunk_embeddings, dim=1)  # (B, H)
        return doc_embedding, attn_weights


class HierarchicalAttentionNetwork(nn.Module):
    """
    HAN-CE: DistilBERT chunk encoder + document-level soft-attention + classifier.
    This is the headline model from the TextGuard 2.0 paper (macro-F1 0.820, risk recall 1.00).
    """

    def __init__(
        self,
        model_name: str = MODEL_NAME,
        num_labels: int = 2,
    ) -> None:
        super().__init__()
        self.chunk_encoder = AutoModel.from_pretrained(model_name)
        hidden_size = self.chunk_encoder.config.hidden_size
        self.doc_attention = DocumentAttentionLayer(hidden_size)
        self.classifier = nn.Linear(hidden_size, num_labels)

    def forward(
        self,
        input_ids: torch.Tensor,       # (batch, num_chunks, seq_len)
        attention_mask: torch.Tensor,  # (batch, num_chunks, seq_len)
    ) -> tuple[torch.Tensor, torch.Tensor]:
        batch_size, num_chunks, seq_len = input_ids.size()

        # Flatten for DistilBERT: (batch * num_chunks, seq_len)
        input_ids_flat = input_ids.view(-1, seq_len)
        attention_mask_flat = attention_mask.view(-1, seq_len)

        outputs = self.chunk_encoder(
            input_ids=input_ids_flat,
            attention_mask=attention_mask_flat,
        )
        # [CLS] token as chunk representation
        chunk_embeddings = outputs.last_hidden_state[:, 0, :]
        chunk_embeddings = chunk_embeddings.view(batch_size, num_chunks, -1)

        doc_embedding, attn_weights = self.doc_attention(chunk_embeddings)
        logits = self.classifier(doc_embedding)
        return logits, attn_weights