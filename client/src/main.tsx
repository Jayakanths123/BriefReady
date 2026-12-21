import React from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { briefReadyApi, setApiAvailabilityHandler, type ApiAvailability, type ApiRequestSnapshot, type ApiRun } from "./api.js";
import { engineLabel, runProblemMessage } from "./runDisplay.js";
import type { ApprovalDecision, Category, Item, Proposal, Status } from "@briefready/shared";
const statuses: Status[] = ["Confirmed", "Unclear", "Missing", "Excluded"];
const categories: Category[] = [
  "functional",
  "design",
  "schedule",
  "commercial",
  "technical",
  "content",
  "acceptance",
  "integration",
  "other",
];
const flagDescriptions: Record<string, string> = {
  multiple_occurrences: "The exact quote appears more than once in its source.",
  normalized_match: "The source quote was located using normalized matching.",
  weak_support: "The quote only partially supports this item.",
  unsupported: "The quote does not support this item.",
  unverified: "This item could not be verified.",
  blocked: "This item needs review before it can be approved.",
  negation_conflict: "The quote contains an exclusion that conflicts with the proposed status.",
  condition_conflict: "The quote contains conditional language that conflicts with the proposed status.",
  status_forced_by_rule: "A deterministic rule changed the proposed status.",
  vague_date: "The date is not specific enough to confirm.",
  needs_reextract: "The item needs a corrected quotation.",
  reextract_exhausted: "Automatic quote repair attempts were exhausted.",
  edited_by_user: "This item was edited by a user.",
  injection_suspected: "The source contains text that resembles an instruction to the model.",
};

type ItemEdit = {
  ref: string;
  statement: string;
  status: Status;
  category: Category;
};

type ProposalEdit = ItemEdit & { id: string | number };

function App() {
  const [text, setText] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [snapshot, setSnapshot] = React.useState<ApiRequestSnapshot | null>(null);
  const [savedRequests, setSavedRequests] = React.useState<Array<{
    id: string;
    title: string;
    currentVersion: number;
    createdAt: string;
  }>>([]);
  const [run, setRun] = React.useState<ApiRun | null>(null);
  const [replyText, setReplyText] = React.useState("");
  const [brief, setBrief] = React.useState("");
  const [selectedVersion, setSelectedVersion] = React.useState(0);
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [selectedItemId, setSelectedItemId] = React.useState<string | number | null>(null);
  const [itemEdit, setItemEdit] = React.useState<ItemEdit | null>(null);
  const [proposalEdit, setProposalEdit] = React.useState<ProposalEdit | null>(null);
  const [history, setHistory] = React.useState<Item[] | null>(null);
  const [activityOpen, setActivityOpen] = React.useState(true);
  const [apiState, setApiState] = React.useState<ApiAvailability | null>(null);

  React.useEffect(() => {
    setApiAvailabilityHandler(setApiState);
    return () => setApiAvailabilityHandler(null);
  }, []);

  function displayError(caught: unknown, fallback: string) {
    setError(caught instanceof Error ? caught.message : fallback);
  }

  async function refreshRequests() {
    try {
      const result = await briefReadyApi.listRequests();
      setSavedRequests(result.requests);
    } catch (caught) {
      displayError(caught, "Could not load saved requests");
    }
  }

  React.useEffect(() => {
    void refreshRequests();
    const requested = new URLSearchParams(window.location.search).get("request");
    if (requested) void loadRequest(requested);
  }, []);

  function selectEvidence(id: string | number) {
    setSelectedItemId(id);
    window.requestAnimationFrame(() => {
      const target = Array.from(document.querySelectorAll<HTMLElement>("[data-evidence-ids]"))
        .find((element) => element.dataset.evidenceIds?.split(" ").includes(String(id)));
      target?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "center",
      });
    });
  }

  function selectItem(item: Item) {
    selectEvidence(item.id);
  }

  function sourceText(source: ApiRequestSnapshot["sources"][number]) {
    const itemEvidence = snapshot?.items.filter((item) =>
      item.sourceLabel === source.label
      && item.quote
      && item.startOffset !== null
      && item.endOffset !== null,
    ) ?? [];
    const proposalEvidence = snapshot?.proposals
      .filter((proposal) => proposal.sourceLabel === source.label)
      .map((proposal) => ({
        id: `proposal-${proposal.id}`,
        ref: `P${proposal.id}`,
        startOffset: proposal.startOffset,
        endOffset: proposal.endOffset,
      })) ?? [];
    const evidence = [...itemEvidence, ...proposalEvidence];
    const starts = new Set([0, source.text.length]);
    evidence.forEach((item) => {
      starts.add(item.startOffset!);
      starts.add(item.endOffset!);
    });
    const points = Array.from(starts).sort((a, b) => a - b);
    return points.slice(0, -1).map((start, index) => {
      const end = points[index + 1];
      const value = source.text.slice(start, end);
      const overlapping = evidence.filter((item) =>
        item.startOffset! < end && item.endOffset! > start,
      );
      if (!overlapping.length) return <React.Fragment key={start}>{value}</React.Fragment>;
      const isSelected = overlapping.some((item) => item.id === selectedItemId);
      const refs = overlapping.map((item) => item.ref).join(", ");
      const selectOverlapping = () => {
        const currentIndex = overlapping.findIndex((item) => item.id === selectedItemId);
        const next = overlapping[(currentIndex + 1) % overlapping.length];
        selectEvidence(next.id);
      };
      return (
        <mark
          key={start}
          data-evidence-ids={overlapping.map((item) => String(item.id)).join(" ")}
          className={isSelected ? "evidence selected" : "evidence"}
          title={`Evidence for ${refs}`}
          role="button"
          tabIndex={0}
          aria-label={`Select evidence for ${refs}`}
          onClick={selectOverlapping}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              selectOverlapping();
            }
          }}
        >
          {value}
        </mark>
      );
    });
  }

  async function poll(runId: string, requestId: string) {
    setRun(null);
    for (let attempt = 0; attempt < 120; attempt += 1) {
      try {
        const status = await briefReadyApi.getRun(runId);
        setRun(status);
        if (status.state !== "running") {
          setSnapshot(await briefReadyApi.getRequest(requestId));
          if (status.state === "failed" || status.state === "partial") {
            setError(runProblemMessage(status));
          }
          return;
        }
      } catch (caught) {
        displayError(caught, "Could not read run");
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    setError("Analysis is taking longer than expected. You can retry it from the activity panel.");
  }

  async function create() {
    setError("");
    setBusy(true);
    setSnapshot(null);
    setRun(null);
    setBrief("");
    try {
      const result = await briefReadyApi.createRequest(text, title || undefined);
      await poll(result.runId, result.requestId);
      await refreshRequests();
    } catch (caught) {
      displayError(caught, "Could not create request");
    } finally {
      setBusy(false);
    }
  }

  async function loadRequest(requestId: string) {
    if (!requestId) return;
    setError("");
    setBusy(true);
    setRun(null);
    try {
      const loaded = await briefReadyApi.getRequest(requestId);
      setSnapshot(loaded);
      setTitle(loaded.request.title);
      setText(loaded.sources.find((source) => source.kind === "request")?.text ?? "");
      setSelectedVersion(loaded.currentVersion);
      setBrief("");
      if (loaded.currentVersion > 0) {
        const latestBrief = await briefReadyApi.getBrief(requestId);
        setBrief(latestBrief.markdown);
        setSelectedVersion(latestBrief.version);
      }
      if (loaded.activeRun) {
        const activeRun = await briefReadyApi.getRun(loaded.activeRun.id);
        setRun(activeRun);
        if (activeRun.state === "running") {
          await poll(activeRun.id, requestId);
        }
      }
    } catch (caught) {
      displayError(caught, "Could not load request");
    } finally {
      setBusy(false);
    }
  }

  async function applyDecisions(decisions: ApprovalDecision[], approveAll = false) {
    if (!snapshot) return;
    setError("");
    setBusy(true);
    try {
      const result = await briefReadyApi.approve(snapshot.request.id, {
        baseVersion: snapshot.currentVersion,
        approveAll,
        decisions,
      });
      setBrief(result.brief);
      setSelectedVersion(result.version);
      setSnapshot(await briefReadyApi.getRequest(snapshot.request.id));
      await refreshRequests();
      setItemEdit(null);
      setProposalEdit(null);
    } catch (caught) {
      displayError(caught, "Could not save review");
    } finally {
      setBusy(false);
    }
  }

  async function sendReply() {
    if (!snapshot) return;
    setError("");
    setBusy(true);
    try {
      const result = await briefReadyApi.reply(snapshot.request.id, replyText);
      setReplyText("");
      await poll(result.runId, snapshot.request.id);
      await refreshRequests();
    } catch (caught) {
      displayError(caught, "Could not analyse reply");
    } finally {
      setBusy(false);
    }
  }

  async function retryAnalysis() {
    if (!snapshot) return;
    setError("");
    setBusy(true);
    try {
      const result = await briefReadyApi.retryRun(snapshot.request.id);
      await poll(result.runId, snapshot.request.id);
    } catch (caught) {
      displayError(caught, "Could not retry analysis");
    } finally {
      setBusy(false);
    }
  }

  async function showHistory(item: Item) {
    if (!snapshot) return;
    setError("");
    try {
      setHistory(await briefReadyApi.getItemHistory(snapshot.request.id, item.ref));
    } catch (caught) {
      displayError(caught, "Could not load item history");
    }
  }

  async function changeBriefVersion(version: number) {
    if (!snapshot) return;
    setError("");
    try {
      const result = await briefReadyApi.getBrief(snapshot.request.id, version);
      setBrief(result.markdown);
      setSelectedVersion(result.version);
    } catch (caught) {
      displayError(caught, "Could not load brief version");
    }
  }

  async function deleteCurrentRequest() {
    if (!snapshot) return;
    setError("");
    setBusy(true);
    try {
      await briefReadyApi.deleteRequest(snapshot.request.id);
      setSnapshot(null);
      setRun(null);
      setBrief("");
      setSelectedVersion(0);
      await refreshRequests();
    } catch (caught) {
      displayError(caught, "Could not delete request");
    } finally {
      setBusy(false);
    }
  }

  function startItemEdit(item: Item) {
    setItemEdit({
      ref: item.ref,
      statement: item.statement,
      status: item.status,
      category: item.category,
    });
  }

  function submitItemEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!itemEdit) return;
    void applyDecisions([{
      targetType: "item",
      ref: itemEdit.ref,
      action: "edit",
      edits: {
        statement: itemEdit.statement,
        status: itemEdit.status,
        category: itemEdit.category,
      },
    }]);
  }

  function startProposalEdit(proposal: Proposal) {
    const afterValue = proposal.payload.after;
    const after = typeof afterValue === "object" && afterValue !== null
      ? afterValue as Record<string, unknown>
      : {};
    setProposalEdit({
      id: proposal.id,
      ref: proposal.ref ?? "",
      statement: typeof after.statement === "string" ? after.statement : "",
      status: statuses.includes(after.status as Status) ? after.status as Status : "Confirmed",
      category: categories.includes(after.category as Category) ? after.category as Category : "other",
    });
  }

  function submitProposalEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!proposalEdit) return;
    void applyDecisions([{
      targetType: "proposal",
      id: proposalEdit.id,
      action: "edit",
      edits: {
        statement: proposalEdit.statement,
        status: proposalEdit.status,
        category: proposalEdit.category,
      },
    }]);
  }

  async function copyText(value: string) {
    try {
      await navigator.clipboard.writeText(value);
    } catch (caught) {
      displayError(caught, "Could not copy to clipboard");
    }
  }

  function downloadBrief() {
    if (!brief) return;
    const blob = new Blob([brief], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `briefready-v${selectedVersion}.md`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function renderStatus(status: Status) {
    const icon = status === "Confirmed" ? "✓"
      : status === "Unclear" ? "?"
        : status === "Missing" ? "＋" : "×";
    return <span className={`status-badge ${status.toLowerCase()}`}><span aria-hidden="true">{icon}</span> {status}</span>;
  }

  return (
    <main>
      <header className="topbar">
        <strong>briefready. ✦</strong>
        <span>no quote, no claim.</span>
      </header>
      <section className="workspace">
        <h1>paste what the client said.</h1>
        <label>
          saved requests
          <select value="" onChange={(event) => void loadRequest(event.target.value)} disabled={busy || !savedRequests.length}>
            <option value="">{savedRequests.length ? "Open a saved request…" : "No saved requests yet"}</option>
            {savedRequests.map((saved) => (
              <option key={saved.id} value={saved.id}>
                {saved.title} · v{saved.currentVersion}
              </option>
            ))}
          </select>
        </label>
        <label>
          title
          <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} />
        </label>
        <label>
          client request
          <textarea value={text} maxLength={6000} onChange={(event) => setText(event.target.value)} />
        </label>
        <button type="button" onClick={create} disabled={!text.trim() || busy}>
          {busy ? "Working…" : "Analyze"}
        </button>

        {apiState === "retrying" && (
          <p className="warning" role="status">Can't reach the API, retrying…</p>
        )}
        {apiState === "down" && (
          <div className="error" role="alert">
            <p>Can't reach the API. Check that the server is running.</p>
            <button type="button" className="secondary-button" onClick={() => void refreshRequests()}>
              Retry
            </button>
          </div>
        )}
        {error && apiState !== "down" && <p role="alert" className="error">{error}</p>}
        {run && (
          <section className="activity-panel">
            <button type="button" className="text-button" aria-expanded={activityOpen} onClick={() => setActivityOpen(!activityOpen)}>
              Agent activity · <span className="run-state">{run.state}</span>
              {activityOpen ? " −" : " +"}
            </button>
            <p>
              <span className="engine-badge">{engineLabel(run)}</span>
              {" · "}
              {run.fallbackUsed ? "fallback used · " : ""}
              {run.toolCalls} tool calls · {run.tokens} tokens
            </p>
            {(run.state === "partial" || run.state === "failed") && run.rootCause && (
              <p className="warning">{run.rootCause.hint}</p>
            )}
            {(run.state === "partial" || run.state === "failed") && (
              <button type="button" onClick={retryAnalysis} disabled={busy}>Retry analysis</button>
            )}
            {activityOpen && (
              <ol className="activity-steps" aria-live="polite">
                {run.steps.map((step) => (
                  <li key={step.id}>
                    <strong>{step.agent}</strong>
                    {" · "}{step.tool ?? step.kind}
                    {" · "}{step.resultStatus}
                    {" · "}{step.durationMs} ms
                    {step.errorCode && <small> · {step.errorCode}</small>}
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}

        {snapshot && (
          <>
            <div className="request-heading">
              <h2>{snapshot.request.title}</h2>
              <button type="button" className="secondary-button" onClick={deleteCurrentRequest} disabled={busy}>
                Delete request
              </button>
            </div>
            {snapshot.injectionSuspected && (
              <p className="warning" role="alert">Instruction-like text was detected in a source. It is treated as untrusted data; no approval happens automatically.</p>
            )}
            <div className="grid">
              <section className="source-panel">
                <h2>source ledger</h2>
                {snapshot.sources.map((source) => (
                  <p key={source.id}><b>{source.label}</b> {sourceText(source)}</p>
                ))}
              </section>
              <section className="ledger">
                <h2>requirements · v{snapshot.currentVersion}</h2>
                <button type="button" onClick={() => void applyDecisions([], true)} disabled={busy || !snapshot.items.some((item) => item.reviewState === "pending")}>
                  Approve all
                </button>
                {snapshot.items.map((item) => {
                  const blocked = item.flags.includes("blocked");
                  const pending = item.reviewState === "pending";
                  return (
                    <article
                      key={item.id}
                      className={`item ${item.status.toLowerCase()}${item.id === selectedItemId ? " selected-item" : ""}`}
                    >
                      <div className="item-heading">
                        <button type="button" className="text-button" onClick={() => selectItem(item)}>
                          {item.ref}
                        </button>
                        {renderStatus(item.status)}
                        <span className={`review-state ${item.reviewState}`}>{item.reviewState}</span>
                      </div>
                      <p>{item.statement}</p>
                      {item.quote && <blockquote>{item.quote}</blockquote>}
                      {item.status === "Missing" && <p className="muted">{item.rationale}</p>}
                      {item.risk && (
                        <p className="risk-score">
                          risk {item.risk.total} · {item.risk.band}
                        </p>
                      )}
                      <div className="flag-list">
                        {item.flags.map((flag) => (
                          <small key={flag} title={flagDescriptions[flag] ?? flag}>{flag.replaceAll("_", " ")}</small>
                        ))}
                      </div>
                      {blocked && <p className="warning">Blocked: edit this item into a valid state before approving.</p>}
                      {pending && !itemEdit && (
                        <div className="action-row">
                          <button type="button" onClick={() => void applyDecisions([{
                            targetType: "item", ref: item.ref, action: "approve",
                          }])} disabled={busy || blocked}>Approve</button>
                          <button type="button" className="secondary-button" onClick={() => startItemEdit(item)} disabled={busy}>Edit</button>
                          <button type="button" className="secondary-button" onClick={() => void applyDecisions([{
                            targetType: "item", ref: item.ref, action: "reject",
                          }])} disabled={busy}>Reject</button>
                        </div>
                      )}
                      {itemEdit?.ref === item.ref && (
                        <form className="edit-form" onSubmit={submitItemEdit}>
                          <label>statement<input value={itemEdit.statement} onChange={(event) => setItemEdit({ ...itemEdit, statement: event.target.value })} maxLength={200} required /></label>
                          <label>status<select value={itemEdit.status} onChange={(event) => setItemEdit({ ...itemEdit, status: event.target.value as Status })}>
                            {statuses.map((status) => <option key={status}>{status}</option>)}
                          </select></label>
                          <label>category<select value={itemEdit.category} onChange={(event) => setItemEdit({ ...itemEdit, category: event.target.value as Category })}>
                            {categories.map((category) => <option key={category}>{category}</option>)}
                          </select></label>
                          <button type="submit" disabled={busy}>Save edit</button>
                          <button type="button" className="secondary-button" onClick={() => setItemEdit(null)}>Cancel</button>
                        </form>
                      )}
                      <button type="button" className="text-button" onClick={() => void showHistory(item)}>History</button>
                    </article>
                  );
                })}
              </section>
            </div>

            <section className="questions-panel">
              <h2>questions for the client</h2>
              <button type="button" className="secondary-button" onClick={() => void copyText(snapshot.questions.map((question) => `${question.rank}. ${question.text}`).join("\n"))} disabled={!snapshot.questions.length}>
                Copy all questions
              </button>
              {snapshot.questions.map((question) => (
                <div className="question-row" key={question.id}>
                  <p><strong>{question.rank}.</strong> {question.text} <small>{question.ref} · risk {question.total} {question.band}</small></p>
                  <button type="button" className="secondary-button" onClick={() => void copyText(question.text)}>Copy</button>
                </div>
              ))}
            </section>

            {snapshot.currentVersion >= 1 && (
              <section className="reply-panel">
                <h2>reply review</h2>
                <label>
                  client reply
                  <textarea value={replyText} maxLength={6000} onChange={(event) => setReplyText(event.target.value)} />
                </label>
                <button type="button" onClick={sendReply} disabled={!replyText.trim() || busy}>Analyse reply</button>
                {snapshot.proposals.filter((proposal) => proposal.state === "pending").map((proposal) => {
                  const payload = proposal.payload;
                  const evidenceId = `proposal-${proposal.id}`;
                  return (
                    <article key={proposal.id} className={`proposal${selectedItemId === evidenceId ? " selected-item" : ""}`}>
                      <h3>
                        <button type="button" className="text-button" onClick={() => selectEvidence(evidenceId)}>
                          {proposal.kind.replaceAll("_", " ")} · {proposal.ref ?? "new item"}
                        </button>
                      </h3>
                      <p><strong>before:</strong> {JSON.stringify(payload.before ?? "—")}</p>
                      <p><strong>after:</strong> {JSON.stringify(payload.after ?? payload.description ?? "—")}</p>
                      <blockquote>{proposal.quote}</blockquote>
                      <div className="action-row">
                        {proposal.kind === "conflict" || proposal.kind === "repeat" ? (
                          <button type="button" onClick={() => void applyDecisions([{
                            targetType: "proposal", id: proposal.id, action: "acknowledge",
                          }])} disabled={busy}>Acknowledge</button>
                        ) : (
                          <>
                            <button type="button" onClick={() => void applyDecisions([{
                              targetType: "proposal", id: proposal.id, action: "approve",
                            }])} disabled={busy}>Approve</button>
                            <button type="button" className="secondary-button" onClick={() => startProposalEdit(proposal)} disabled={busy}>Edit</button>
                          </>
                        )}
                        <button type="button" className="secondary-button" onClick={() => void applyDecisions([{
                          targetType: "proposal", id: proposal.id, action: "reject",
                        }])} disabled={busy}>Reject</button>
                      </div>
                      {proposalEdit?.id === proposal.id && (
                        <form className="edit-form" onSubmit={submitProposalEdit}>
                          <label>statement<input value={proposalEdit.statement} onChange={(event) => setProposalEdit({ ...proposalEdit, statement: event.target.value })} maxLength={200} required /></label>
                          <label>status<select value={proposalEdit.status} onChange={(event) => setProposalEdit({ ...proposalEdit, status: event.target.value as Status })}>
                            {statuses.map((status) => <option key={status}>{status}</option>)}
                          </select></label>
                          <label>category<select value={proposalEdit.category} onChange={(event) => setProposalEdit({ ...proposalEdit, category: event.target.value as Category })}>
                            {categories.map((category) => <option key={category}>{category}</option>)}
                          </select></label>
                          <button type="submit" disabled={busy}>Save proposal edit</button>
                          <button type="button" className="secondary-button" onClick={() => setProposalEdit(null)}>Cancel</button>
                        </form>
                      )}
                    </article>
                  );
                })}
                {snapshot.proposals.some((proposal) => proposal.state === "pending") === false && (
                  <p className="muted">No pending proposals.</p>
                )}
              </section>
            )}

            {snapshot.versions.length > 0 && (
              <section className="brief-panel">
                <div className="brief-heading">
                  <h2>brief</h2>
                  <label>
                    version
                    <select value={selectedVersion || snapshot.currentVersion} onChange={(event) => void changeBriefVersion(Number(event.target.value))}>
                      {snapshot.versions.map((version) => (
                        <option key={version.version} value={version.version}>Version {version.version}</option>
                      ))}
                    </select>
                  </label>
                </div>
                {brief && <pre>{brief}</pre>}
                <button type="button" className="secondary-button" onClick={() => void copyText(brief)} disabled={!brief}>Copy</button>
                <button type="button" className="secondary-button" onClick={downloadBrief} disabled={!brief}>Download .md</button>
              </section>
            )}
          </>
        )}
      </section>
      {history && (
        <div className="modal-backdrop" role="presentation" onClick={() => setHistory(null)}>
          <section className="history-drawer" role="dialog" aria-modal="true" aria-labelledby="history-title" onClick={(event) => event.stopPropagation()}>
            <button type="button" className="secondary-button" onClick={() => setHistory(null)}>Close</button>
            <h2 id="history-title">item history</h2>
            {history.map((item) => (
              <article key={item.id} className="item">
                <strong>{item.ref} · revision {item.revision}</strong>
                {renderStatus(item.status)}
                <p>{item.statement}</p>
                {item.quote && <blockquote>{item.quote}</blockquote>}
                <small>{item.reviewState} · {item.createdAt}</small>
              </article>
            ))}
          </section>
        </div>
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode><App /></React.StrictMode>,
);
