"use client";

import { useState, useRef, useEffect } from "react";

type Result = {
  risk_label: number;
  risk_label_str: string;
  risk_probability: number;
  attention_weights: number[];
  top_chunk_index: number;
  top_chunk_text: string | null;
  all_chunks: string[];
  risk_sentences: { text: string; risk_probability: number }[];
  annotated_pdf_b64: string;
  error?: string;
};

export default function Home() {
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const handleFile = (f: File) => {
    if (f.type !== "application/pdf") { setError("Only PDF files are supported."); return; }
    setFile(f);
    setResult(null);
    setError(null);
    if (pdfUrl) { URL.revokeObjectURL(pdfUrl); setPdfUrl(null); }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files[0];
    if (f) handleFile(f);
  };

  const handleSubmit = async () => {
    if (!file) return;
    setLoading(true);
    setError(null);
    setResult(null);
    if (pdfUrl) { URL.revokeObjectURL(pdfUrl); setPdfUrl(null); }

    const formData = new FormData();
    formData.append("file", file);

    try {
      const res = await fetch("/api/classify", { method: "POST", body: formData });
      const data = await res.json();
      if (data.error) {
        setError(data.error);
      } else {
        setResult(data);
        // Build blob URL for annotated PDF
        const binary = atob(data.annotated_pdf_b64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        const blob = new Blob([bytes], { type: "application/pdf" });
        setPdfUrl(URL.createObjectURL(blob));
      }
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleDownload = () => {
    if (!pdfUrl || !file) return;
    const a = document.createElement("a");
    a.href = pdfUrl;
    a.download = file.name.replace(".pdf", "_annotated.pdf");
    a.click();
  };

  useEffect(() => {
    return () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl); };
  }, [pdfUrl]);

  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
  const maxWeight = result ? Math.max(...result.attention_weights) : 1;

  // Business-friendly categorization of risk sentences based on keywords
  const categorizeSentence = (text: string) => {
    const lower = text.toLowerCase();
    if (
      lower.includes("financ") ||
      lower.includes("fund") ||
      lower.includes("credit") ||
      lower.includes("disburse") ||
      lower.includes("budget") ||
      lower.includes("cost") ||
      lower.includes("us$") ||
      lower.includes("counterpart")
    ) {
      return { name: "Financial & Funding Risks", color: "#e8c547", icon: "💰" };
    }
    if (
      lower.includes("social") ||
      lower.includes("labor") ||
      lower.includes("wage") ||
      lower.includes("biodivers") ||
      lower.includes("forest") ||
      lower.includes("indigen") ||
      lower.includes("communit") ||
      lower.includes("equity") ||
      lower.includes("exploitation") ||
      lower.includes("dispute")
    ) {
      return { name: "Socio-Environmental Risks", color: "#4caf82", icon: "🌳" };
    }
    if (
      lower.includes("govern") ||
      lower.includes("policy") ||
      lower.includes("regulat") ||
      lower.includes("coordinat") ||
      lower.includes("diplomat") ||
      lower.includes("institution") ||
      lower.includes("rule")
    ) {
      return { name: "Governance & Policy Risks", color: "#3a86ff", icon: "⚖️" };
    }
    return { name: "Operational & Strategic Risks", color: "#ff006e", icon: "⚙️" };
  };

  // Group sentences by compliance category
  const categorizedGroups = result
    ? result.risk_sentences.reduce((acc, sent) => {
        const cat = categorizeSentence(sent.text);
        if (!acc[cat.name]) {
          acc[cat.name] = { ...cat, items: [] };
        }
        acc[cat.name].items.push(sent);
        return acc;
      }, {} as Record<string, { name: string; color: string; icon: string; items: typeof result.risk_sentences }>)
    : {};

  return (
    <main className={`main-container ${result ? "results-active" : ""}`}>
      <div className="bg-glow-1" />
      <div className="bg-glow-2" />
      <header className="header">
        <div className="logo">
          <span className="logo-tg">TG</span>
          <span className="logo-text">TextGuard <span className="logo-version">2.0</span></span>
        </div>
        <p className="tagline">Compliance risk detection for IDB project documents</p>
      </header>

      {/* Upload View */}
      {!result && (
        <section className="upload-section">
          <div
            className={`dropzone ${dragging ? "dragging" : ""} ${file ? "has-file" : ""}`}
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            onClick={() => inputRef.current?.click()}
          >
            <input ref={inputRef} type="file" accept="application/pdf" style={{ display: "none" }}
              onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])} />
            {file ? (
              <div className="file-selected">
                <div className="file-icon">📄</div>
                <div>
                  <p className="file-name">{file.name}</p>
                  <p className="file-size">{(file.size / 1024).toFixed(0)} KB — click to change</p>
                </div>
              </div>
            ) : (
              <div className="drop-prompt">
                <div className="drop-icon">⬆</div>
                <p className="drop-label">Drop a PDF here, or click to browse</p>
                <p className="drop-sub">IDB Technical Cooperation documents, project abstracts</p>
              </div>
            )}
          </div>

          {error && <p className="error-msg">{error}</p>}

          <button className="analyze-btn" onClick={handleSubmit} disabled={!file || loading}>
            {loading ? (
              <span className="btn-loading"><span className="spinner" /> Analyzing…</span>
            ) : "Analyze document"}
          </button>

          {loading && (
            <p className="loading-note">First run takes ~30s to load the model. Subsequent runs are faster.</p>
          )}
        </section>
      )}

      {/* Categorized Analysis Results */}
      {result && (
        <section className="results-wrapper">
          <div className="results-layout">
            
            {/* Left Column: PDF Viewer */}
            {pdfUrl && (
              <div className="pdf-column">
                <div className="pdf-header">
                  <p className="section-label">Annotated Document</p>
                  <button className="download-btn" onClick={handleDownload}>
                    ↓ Download PDF with Highlights
                  </button>
                </div>
                <div className="pdf-viewer-wrap">
                  <iframe
                    ref={iframeRef}
                    src={pdfUrl}
                    className="pdf-viewer"
                    title="Annotated PDF"
                  />
                </div>
                {result.risk_sentences.length > 0 && (
                  <p className="pdf-note">
                    ✨ <strong>{result.risk_sentences.length} concerns</strong> have been highlighted in color inside the PDF pages.
                  </p>
                )}
              </div>
            )}

            {/* Right Column: Executive Compliance Report */}
            <div className="report-column">
              
              {/* Executive Verdict Panel */}
              <div className={`verdict ${result.risk_label === 1 ? "verdict-risk" : "verdict-safe"}`}>
                <div className="verdict-icon">{result.risk_label === 1 ? "⚠️" : "✅"}</div>
                <div className="verdict-text">
                  <p className="verdict-title">COMPLIANCE REVIEW</p>
                  <p className="verdict-label">
                    {result.risk_label === 1 ? "High Compliance Risk Detected" : "Low Compliance Risk Detected"}
                  </p>
                  <p className="verdict-conf">AI Confidence: {pct(result.risk_probability)}</p>
                </div>
                <div className="verdict-bar-wrap">
                  <div className="verdict-bar-fill" style={{ width: pct(result.risk_probability) }} />
                </div>
              </div>

              {/* Top Risk Source */}
              {result.top_chunk_text && (
                <div className="report-card">
                  <p className="section-label">Primary Compliance Risk Area</p>
                  <blockquote className="primary-risk-text">"{result.top_chunk_text}"</blockquote>
                  <div className="primary-risk-meta">
                    <span>Risk significance score:</span>
                    <span className="primary-risk-badge">{(result.attention_weights[result.top_chunk_index] * 100).toFixed(1)}%</span>
                  </div>
                </div>
              )}

              {/* Categorized Risks Accordion */}
              {result.risk_sentences.length > 0 ? (
                <div className="report-card">
                  <p className="section-label">Compliance Risks Identified ({result.risk_sentences.length})</p>
                  <div className="categories-list">
                    {Object.values(categorizedGroups).map((group, i) => (
                      <details key={i} className="category-details" open={i === 0}>
                        <summary className="category-summary">
                          <div className="category-summary-header">
                            <span className="category-icon">{group.icon}</span>
                            <span className="category-name">{group.name}</span>
                            <span className="category-count" style={{ backgroundColor: `${group.color}25`, color: group.color }}>
                              {group.items.length} flagged
                            </span>
                          </div>
                        </summary>
                        <div className="category-content">
                          {group.items.map((s, idx) => (
                            <div key={idx} className="category-item">
                              <p className="category-item-text">{s.text}</p>
                              <span className="category-item-score" style={{ color: group.color }}>
                                {(s.risk_probability * 100).toFixed(0)}% risk
                              </span>
                            </div>
                          ))}
                        </div>
                      </details>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="report-card no-risks">
                  <p className="section-label">Compliance Risks Identified</p>
                  <p className="no-risks-text">🎉 No specific high-risk compliance sentences were detected in the text.</p>
                </div>
              )}

              {/* Technical AI Metrics (For Developers) */}
              <details className="technical-details">
                <summary className="technical-summary">🔧 View Technical AI Metrics (Neural Network)</summary>
                <div className="technical-content">
                  <div className="attn-chart-container">
                    <p className="technical-section-label">Text Segment Attention Distribution</p>
                    <div className="attn-chart">
                      {result.attention_weights.map((w, i) => (
                        <div key={i} className="attn-row">
                          <span className="attn-idx">Segment {i + 1}</span>
                          <div className="attn-bar-bg">
                            <div
                              className={`attn-bar-fill ${i === result.top_chunk_index ? "attn-bar-top" : ""}`}
                              style={{ width: `${(w / maxWeight) * 100}%` }}
                            />
                          </div>
                          <span className="attn-pct">{(w * 100).toFixed(1)}%</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  
                  <div className="all-chunks-container">
                    <p className="technical-section-label">Extracted Text Segments</p>
                    <ol className="chunks-list">
                      {result.all_chunks.map((c, i) => (
                        <li key={i} className={`chunk-item ${i === result.top_chunk_index ? "chunk-item-top" : ""}`}>{c}</li>
                      ))}
                    </ol>
                  </div>
                </div>
              </details>

              <button className="reset-btn" onClick={() => { setResult(null); setFile(null); setError(null); setPdfUrl(null); }}>
                Analyze another document
              </button>
            </div>
            
          </div>
        </section>
      )}
    </main>
  );
}
