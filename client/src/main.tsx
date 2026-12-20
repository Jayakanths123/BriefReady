import React from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { briefReadyApi, type ApiRequestSnapshot } from "./api.js";

const sample = "Build a modern website quickly. Include product listings, but I do not want online payments. We may need an admin dashboard later. Launch by March.";

function App() {
  const [text, setText] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [snapshot, setSnapshot] = React.useState<ApiRequestSnapshot | null>(null);
  const [run, setRun] = React.useState<{ state: string; steps: unknown[] } | null>(null);
  const [replyText, setReplyText] = React.useState("");
  const [brief, setBrief] = React.useState<string>("");
  const [error, setError] = React.useState("");

  async function poll(runId: string, requestId: string) {
    setRun({ state: "running", steps: [] });
    for (let attempt = 0; attempt < 120; attempt += 1) {
      try {
        const status = await briefReadyApi.getRun(runId);
        setRun({ state: status.state, steps: status.steps });
        if (status.state !== "running") {
          setSnapshot(await briefReadyApi.getRequest(requestId));
          return;
        }
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Could not read run");
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  async function create() {
    setError("");
    try {
      const result = await briefReadyApi.createRequest(text, title || undefined);
      await poll(result.runId, result.requestId);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create request");
    }
  }

  async function approveAll() {
    if (!snapshot) return;
    setError("");
    try {
      const result = await briefReadyApi.approveAll(snapshot.request.id, snapshot.currentVersion);
      setBrief(result.brief);
      setSnapshot(await briefReadyApi.getRequest(snapshot.request.id));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not approve");
    }
  }

  async function sendReply() {
    if (!snapshot) return;
    setError("");
    try {
      const result = await briefReadyApi.reply(snapshot.request.id, replyText);
      await poll(result.runId, snapshot.request.id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not analyse reply");
    }
  }

  async function approveProposals() {
    if (!snapshot) return;
    setError("");
    try {
      const result = await briefReadyApi.approveProposals(
        snapshot.request.id,
        snapshot.currentVersion,
        snapshot.proposals.filter((proposal) => proposal.state === "pending"),
      );
      setBrief(result.brief);
      setSnapshot(await briefReadyApi.getRequest(snapshot.request.id));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not approve proposals");
    }
  }

  function sourceText(sourceText: string) {
    const items = snapshot?.items.filter((item) =>
      item.quote && item.startOffset !== null && item.endOffset !== null,
    ) ?? [];
    const starts = new Set([0, sourceText.length]);
    items.forEach((item) => {
      starts.add(item.startOffset!);
      starts.add(item.endOffset!);
    });
    const points = Array.from(starts).sort((a, b) => a - b);
    return points.slice(0, -1).map((start, index) => {
      const end = points[index + 1];
      const value = sourceText.slice(start, end);
      const overlapping = items.filter((item) =>
        item.startOffset! < end && item.endOffset! > start,
      );
      if (!overlapping.length) return <React.Fragment key={start}>{value}</React.Fragment>;
      return (
        <mark key={start} title={overlapping.map((item) => `${item.ref}: ${item.statement}`).join(" · ")}>
          {value}
        </mark>
      );
    });
  }

  return (
    <main>
      <header className="topbar">
        <strong>briefready. ✦</strong>
        <span>no quote, no claim.</span>
      </header>
      <section className="workspace">
        <h1>paste what the client said.</h1>
        <button type="button" onClick={() => { setTitle("Golden sample"); setText(sample); }}>
          Load sample request
        </button>
        <label>
          title
          <input value={title} onChange={(event) => setTitle(event.target.value)} />
        </label>
        <label>
          client request
          <textarea value={text} maxLength={6000} onChange={(event) => setText(event.target.value)} />
        </label>
        <button type="button" onClick={create} disabled={!text.trim()}>
          Analyze
        </button>

        {error && <p role="alert" className="error">{error}</p>}
        {run && <div aria-live="polite" className="activity">run: {run.state}</div>}

        {snapshot && (
          <>
            {snapshot.injectionSuspected && (
              <p className="warning" role="alert">Injection-like instructions were detected. No approval was created automatically.</p>
            )}
            <div className="grid">
              <section className="source-panel">
                <h2>source ledger</h2>
                {snapshot.sources.map((source) => (
                  <p key={source.id}><b>{source.label}</b> {sourceText(source.text)}</p>
                ))}
              </section>
              <section className="ledger">
                <h2>requirements · v{snapshot.currentVersion}</h2>
                <button type="button" onClick={approveAll}>Approve all</button>
                {snapshot.items.map((item) => (
                  <article key={item.id} className={`item ${item.status.toLowerCase()}`}>
                    <div><strong>{item.ref}</strong> · {item.status}</div>
                    <p>{item.statement}</p>
                    {item.quote && <blockquote>{item.quote}</blockquote>}
                    {item.risk && <span>{item.risk.total} · {item.risk.band}</span>}
                    <div>{item.flags.map((flag) => <small key={flag}>{flag}</small>)}</div>
                  </article>
                ))}
              </section>
            </div>

            {snapshot.currentVersion >= 1 && (
              <section>
                <h2>reply review</h2>
                <textarea
                  value={replyText}
                  maxLength={6000}
                  onChange={(event) => setReplyText(event.target.value)}
                  aria-label="Client reply"
                />
                <button type="button" onClick={sendReply}>Analyse reply</button>
                {snapshot.proposals.filter((proposal) => proposal.state === "pending").map((proposal) => (
                  <article key={proposal.id}>
                    <strong>{proposal.kind} · {proposal.ref ?? "new item"}</strong>
                  </article>
                ))}
                {snapshot.proposals.some((proposal) => proposal.state === "pending") &&
                  <button type="button" onClick={approveProposals}>Approve proposals</button>}
              </section>
            )}

            {brief && (
              <section>
                <h2>brief</h2>
                <pre>{brief}</pre>
                <button type="button" onClick={() => navigator.clipboard.writeText(brief)}>Copy</button>
              </section>
            )}
          </>
        )}
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode><App /></React.StrictMode>,
);
