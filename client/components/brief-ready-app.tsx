'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Activity, ArrowDown, ArrowRight, ArrowUpRight, Ban, Check, CheckCheck, ChevronDown, CircleDashed, CircleHelp, Clock3, Command, Copy, FileText, Filter, History, Layers3, ListChecks, LoaderCircle, LockKeyhole, Menu, Moon, MoreHorizontal, PanelLeftClose, Plus, Search, Send, Settings2, ShieldCheck, Sparkles, Sun, TriangleAlert, X } from 'lucide-react'
import { ApiClientError, approve, createRequest, getRequest, getRun, listRequests, postReply, retryRun, waitForRun } from '@/lib/api'
import { sampleReply, sampleRequest, wait } from '@/lib/mockEngine'
import { dur, ease, spring, stagger } from '@/lib/motion'
import type { Item, Proposal, Question, Source, Status } from '@/lib/types'

const tabs = ['Ledger', 'Questions', 'Brief', 'Activity'] as const
type Tab = typeof tabs[number]
const statusColors: Record<Status, string> = { Confirmed: 'var(--confirmed)', Unclear: 'var(--unclear)', Missing: 'var(--missing)', Excluded: 'var(--excluded)' }
const riskLabel = (score?: number) => score === undefined ? '' : score >= 6 ? 'High' : score >= 3 ? 'Medium' : 'Low'

function CharacterRing({ value, max = 6000 }: { value: number; max?: number }) {
  const ratio = Math.min(value / max, 1)
  const color = ratio >= 1 ? 'var(--excluded)' : ratio >= 0.9 ? 'var(--unclear)' : 'var(--accent)'
  return <div className="char-count" aria-label={`${value} of ${max} characters`}><svg viewBox="0 0 34 34" aria-hidden="true"><circle cx="17" cy="17" r="14" className="ring-track"/><circle cx="17" cy="17" r="14" className="ring-progress" style={{ stroke: color, strokeDashoffset: `${88 - 88 * ratio}` }}/></svg><span>{value.toLocaleString()}<small> / {max.toLocaleString()}</small></span></div>
}

function StatusBadge({ status }: { status: Status }) { const Icon = status === 'Confirmed' ? Check : status === 'Unclear' ? CircleHelp : status === 'Missing' ? CircleDashed : Ban; return <span className={`status-badge status-${status.toLowerCase()}`}><Icon size={13} aria-hidden="true"/>{status}</span> }
function RiskRing({ score, band, small = false }: { score: number; band: string; small?: boolean }) {
  const circumference = 2 * Math.PI * 17
  return <div className={`risk-ring ${small ? 'small' : ''} risk-${band.toLowerCase()}`}><svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="17" className="risk-track"/><circle cx="20" cy="20" r="17" className="risk-fill" style={{ strokeDasharray: circumference, strokeDashoffset: circumference * (1 - score / 8) }}/></svg><span>{score}</span></div>
}
function IconButton({ title, onClick, children, className = '' }: { title: string; onClick: () => void; children: React.ReactNode; className?: string }) { return <button type="button" aria-label={title} title={title} onClick={onClick} className={`icon-button ${className}`}>{children}</button> }

function SourceText({ text, items, selected, onSelect }: { text: string; items: Item[]; selected: string | null; onSelect: (ref: string) => void }) {
  const ranges = items.filter((item) => item.quote && item.start !== null && item.end !== null && text.slice(item.start, item.end) === item.quote).map((item) => ({ start: item.start as number, end: item.end as number, item })).sort((a, b) => a.start - b.start || b.end - a.end)
  const segments: { text: string; item?: Item }[] = []
  let cursor = 0
  for (const range of ranges) {
    if (range.start < cursor) continue
    if (range.start > cursor) segments.push({ text: text.slice(cursor, range.start) })
    segments.push({ text: text.slice(range.start, range.end), item: range.item })
    cursor = range.end
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor) })
  return <p className="source-copy">{segments.map((part, index) => part.item ? <mark key={`${part.item.ref}-${index}`} onClick={() => onSelect(part.item!.ref)} className={selected === part.item.ref ? 'selected' : ''} style={{ '--mark': statusColors[part.item.status] } as React.CSSProperties} title={`${part.item.ref} · ${part.item.status}`}>{part.text}</mark> : <span key={index}>{part.text}</span>)}</p>
}

const agentLabels: Record<string, string> = { extractor: 'Extractor', validator: 'Validator', gap_finder: 'Gap Finder', risk: 'Risk', clarification: 'Clarification', reply: 'Reply', orchestrator: 'Orchestrator' }
const pipelineAgents = ['extractor', 'validator', 'gap_finder', 'risk', 'clarification']

function PipelineView({ runId, onComplete }: { runId: string; onComplete: (state: string) => void }) {
  const [run, setRun] = useState<{ state: string; steps: { seq: number; agent: string; kind: string; tool?: string; status: string; durationMs: number; note?: string }[] } | null>(null)
  const finishedRef = useRef(false)
  useEffect(() => {
    let cancelled = false
    const tick = async () => {
      try {
        const current = await getRun(runId)
        if (cancelled) return
        setRun(current)
        if (current.state !== 'running' && !finishedRef.current) {
          finishedRef.current = true
          onComplete(current.state)
        }
      } catch {
        if (!cancelled && !finishedRef.current) {
          finishedRef.current = true
          onComplete('failed')
        }
      }
    }
    void tick()
    const timer = window.setInterval(() => void tick(), 2500)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [runId, onComplete])
  const steps = run?.steps ?? []
  const toolSteps = steps.filter((step) => step.kind === 'tool_call').slice(-6).reverse()
  const lastAgentIndex = Math.max(-1, ...steps.map((step) => pipelineAgents.indexOf(step.agent)))
  const agentDone = (agent: string, index: number) => {
    if (!run || run.state === 'running') return index < lastAgentIndex
    return true
  }
  const agentActive = (agent: string, index: number) => run?.state === 'running' && index === lastAgentIndex && steps.some((step) => step.agent === agent)
  return <motion.section className="pipeline-card glass" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring.gentle}>
    <div className="pipeline-head"><div><div className="eyebrow">ANALYSIS RUN</div><h2>Reading the request</h2><p>Every statement is checked against the original words.</p></div><span className="live-label"><i/> {run?.state === 'running' ? 'Running' : run ? run.state : 'Connecting'}</span></div>
    <div className="orchestrator"><Sparkles size={15}/> Orchestrator <span>coordinating {pipelineAgents.length} agents</span></div>
    <div className="agent-track"><div className="track-line"><motion.div animate={{ scaleX: run?.state && run.state !== 'running' ? 1 : Math.min((lastAgentIndex + 1) / pipelineAgents.length, 1) }} transition={spring.smooth} /></div>{pipelineAgents.map((agent, i) => { const label = agentLabels[agent] ?? agent; const done = agentDone(agent, i); const active = agentActive(agent, i); return <motion.div key={agent} className={`agent-node ${done ? 'done' : active ? 'active' : ''}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * stagger }}><span className="node-icon">{done ? <Check size={14}/> : active ? <LoaderCircle size={14} className="spin"/> : <span>{i + 1}</span>}</span><span>{label}</span></motion.div> })}</div>
    {steps.some((step) => step.kind === 'retry' || step.status === 'rejected') && <motion.div className="retry-note" initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }}><ArrowUpRight size={14}/> Re-checking items <span>The validator asked for a closer look</span></motion.div>}
    <div className="tool-log"><div className="log-title">LIVE TOOL LOG <span>{steps.filter((step) => step.kind === 'tool_call').length} calls</span></div>{toolSteps.length ? toolSteps.map((step) => <motion.div className="tool-line" key={step.seq} initial={{ opacity: 0, y: -8, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={spring.snappy}><span className="log-dot"/>{step.status !== 'ok' ? <TriangleAlert size={13} className="log-check"/> : <Check size={13} className="log-check"/>}<code>{agentLabels[step.agent] ?? step.agent} · {step.tool ?? step.kind}{step.note ? ` · ${step.note.slice(0, 60)}` : ''}</code></motion.div>) : <div className="tool-line"><span className="log-dot"/><code>Waiting for the first tool call…</code></div>}</div>
  </motion.section>
}

function BriefDocument({ items, version, compare, setCompare, onCopy }: { items: Item[]; version: number; compare: boolean; setCompare: (v: boolean) => void; onCopy: () => void }) {
  const groups: [string, Status[]][] = [['In scope', ['Confirmed']], ['Out of scope', ['Excluded']], ['Open decisions · To be confirmed', ['Unclear', 'Missing']]]
  return <div className="brief-area"><div className="brief-actions"><div className="select-version"><FileText size={16}/><span>Version {version}</span><ChevronDown size={14}/></div><button className={`subtle-button ${compare ? 'active' : ''}`} onClick={() => setCompare(!compare)}><Layers3 size={15}/> Compare with previous</button><button className="subtle-button" onClick={onCopy}><Copy size={15}/> Copy</button><button className="subtle-button" onClick={() => { const blob = new Blob([`# Project brief\n\n${groups.map(([title, statuses]) => `## ${title}\n${items.filter((item) => statuses.includes(item.status)).map((item) => `- ${item.ref} ${item.statement}`).join('\n') || 'None.'}`).join('\n\n')}`], { type: 'text/markdown' }); const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `project-brief-v${version}.md`; link.click(); URL.revokeObjectURL(link.href) }}><ArrowDown size={15}/> Download .md</button></div><motion.article className="paper" key={version} initial={{ opacity: 0, y: 5, filter: 'blur(3px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} transition={{ duration: .28 }}><div className="paper-kicker">BRIEFREADY <span>·</span> VERSION {version}</div><h1>Project brief</h1><p className="paper-date">Prepared {version > 1 ? 'today' : 'just now'} <span className="frozen"><LockKeyhole size={12}/> Frozen</span></p>{groups.map(([title, statuses]) => { const matching = items.filter((item) => statuses.includes(item.status)); return <section key={title} className="paper-section"><h2>{title}</h2>{matching.length ? <ul>{matching.map((item) => <li key={item.ref} className={compare && version > 1 && ['R3', 'R6'].includes(item.ref) ? 'changed' : ''}><strong>{item.ref}</strong><span>{item.statement}</span>{item.quote && <small>“{item.quote}” · {item.sourceLabel}</small>}</li>)}</ul> : <p className="paper-none">None.</p>}</section> })}<div className="paper-sources"><span>Sources</span><p>S1 · Client request{version > 1 ? '　 S2 · Client reply' : ''}</p></div></motion.article></div>
}

function QuestionList({ questions, items, onCopy, onReply }: { questions: Question[]; items: Item[]; onCopy: (text: string) => void; onReply?: () => void }) {
  const [copied, setCopied] = useState<string | null>(null)
  return <section className="question-page"><div className="section-heading"><div><div className="eyebrow">CLIENT FOLLOW-UP</div><h2>Questions for your client</h2><p>Send these in this order. The riskiest gaps come first.</p></div>{onReply && <button className="mini-primary" onClick={onReply}><Plus size={14}/> Add client reply</button>}<button className="subtle-button" onClick={() => { onCopy(questions.map((q, i) => `${i + 1}. ${q.text}`).join('\n')); setCopied('all'); setTimeout(() => setCopied(null), 1600) }}><Copy size={15}/>{copied === 'all' ? 'Copied' : 'Copy all'}</button></div><div className="question-list">{questions.map((q, index) => <motion.article key={q.ref} className="question-card" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * stagger }}><div className="question-rank">{q.rank}</div><RiskRing score={q.total} band={q.band} small/><div className="question-body"><div className="question-ref">{q.ref} <span>·</span> {items.find((item) => item.ref === q.ref)?.statement ?? 'Open question'}</div><p>{q.text}</p><span className={`risk-text ${q.band.toLowerCase()}`}>{q.band} priority · {q.total}/8</span></div><IconButton title="Copy question" onClick={() => { onCopy(q.text); setCopied(q.ref); setTimeout(() => setCopied(null), 1600) }}>{copied === q.ref ? <Check size={16}/> : <Copy size={16}/>}</IconButton></motion.article>)}</div><details className="scoring-details"><summary><CircleHelp size={16}/> How scoring works <ChevronDown size={15}/></summary><p>Each dimension is scored from 0 (no meaningful risk) to 2 (high impact). The total helps prioritize what to clarify first.</p><div className="score-grid"><span>Dimension</span><span>0 · Low</span><span>1 · Medium</span><span>2 · High</span><b>Scope</b><span>Clear</span><span>Some ambiguity</span><span>Major open scope</span><b>Schedule</b><span>No deadline risk</span><span>Timing unclear</span><span>Critical date</span><b>Commercial</b><span>Low cost impact</span><span>Possible rework</span><span>Quote may change</span><b>Dependency</b><span>Self-contained</span><span>Some input needed</span><span>External blocker</span></div></details></section>
}

export function BriefReadyApp() {
  const reduceMotion = useReducedMotion()
  const [text, setText] = useState('')
  const [replyText, setReplyText] = useState(sampleReply)
  const [analyzing, setAnalyzing] = useState(false)
  const [tab, setTab] = useState<Tab>('Ledger')
  const [items, setItems] = useState<Item[]>([])
  const [questions, setQuestions] = useState<Question[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [filter, setFilter] = useState('All')
  const [dark, setDark] = useState(false)
  const [requestReady, setRequestReady] = useState(false)
  const [requestId, setRequestId] = useState('')
  const [requestTitle, setRequestTitle] = useState('')
  const [pendingRun, setPendingRun] = useState<{ requestId: string; runId: string } | null>(null)
  const [latestRunId, setLatestRunId] = useState<string | null>(null)
  const [history, setHistory] = useState<{ id: string; title: string; currentVersion: number }[]>([])
  const [sources, setSources] = useState<Source[]>([])
  const [replySourceText, setReplySourceText] = useState(sampleReply)
  const [briefSnapshots, setBriefSnapshots] = useState<Record<number, Item[]>>({})
  const [version, setVersion] = useState(0)
  const [selectedVersion, setSelectedVersion] = useState(1)
  const [compare, setCompare] = useState(false)
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [replyOpen, setReplyOpen] = useState(false)
  const [replyAnalyzing, setReplyAnalyzing] = useState(false)
  const [replyStatus, setReplyStatus] = useState<string>('')
  const [inspectorOpen, setInspectorOpen] = useState(true)
  const [toast, setToast] = useState('')
  const [filterOpen, setFilterOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [editRef, setEditRef] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const [copied, setCopied] = useState(false)
  const activeItem = items.find((item) => item.ref === selected) ?? null
  const pending = items.filter((item) => item.reviewState === 'pending' && !item.flags.includes('blocked')).length
  const reviewed = items.filter((item) => item.reviewState !== 'pending').length
  const filteredItems = useMemo(() => filter === 'All' ? items : items.filter((item) => item.status === filter), [filter, items])
  const notify = useCallback((message: string) => { setToast(message); window.setTimeout(() => setToast(''), 3500) }, [])
  useEffect(() => {
    setEditRef(null)
    setEditText('')
  }, [tab])
  const applySnapshot = useCallback(async (id: string) => {
    const snapshot = await getRequest(id)
    setRequestId(id)
    setRequestTitle(snapshot.title)
    setSources(snapshot.sources)
    setItems(snapshot.items)
    setQuestions(snapshot.questions)
    setProposals(snapshot.proposals)
    setVersion(snapshot.currentVersion)
    setBriefSnapshots(Object.fromEntries(snapshot.versions.map((entry) => [entry.version, entry.snapshot ?? []])))
    setLatestRunId(snapshot.activeRun?.id ?? null)
    if (snapshot.injectionSuspected) notify('Possible prompt injection detected in the source text.')
    return snapshot
  }, [notify])
  const completeAnalyze = useCallback(async (runState: string) => {
    if (!pendingRun) return
    try {
      const snapshot = await applySnapshot(pendingRun.requestId)
      setRequestReady(true)
      setAnalyzing(false)
      setTab('Ledger')
      setSelected(snapshot.items[0]?.ref ?? null)
      if (runState !== 'succeeded') {
        notify(runState === 'partial'
          ? 'Analysis partially completed — review what was found.'
          : 'Analysis failed. Open Activity to see what went wrong.')
      }
    } catch (error) {
      setAnalyzing(false)
      notify(error instanceof Error ? error.message : 'The analysis could not be loaded.')
    }
  }, [pendingRun, applySnapshot, notify])
  const startAnalyze = () => {
    if (!text.trim() || text.length > 6000 || analyzing) return
    setAnalyzing(true)
    void (async () => {
      try {
        const created = await createRequest(text)
        setPendingRun({ requestId: created.requestId, runId: created.runId })
      } catch (error) {
        setAnalyzing(false)
        notify(error instanceof Error ? error.message : 'The request could not be created.')
      }
    })()
  }
  const loadSample = async () => { setText(''); for (let i = 1; i <= sampleRequest.length; i += 3) { setText(sampleRequest.slice(0, i)); await wait(8) } setText(sampleRequest) }
  const loadRequest = useCallback(async (id: string) => {
    try {
      await applySnapshot(id)
      setRequestReady(true)
      setAnalyzing(false)
      setTab('Ledger')
    } catch (error) {
      notify(error instanceof Error ? error.message : 'The request could not be loaded.')
    }
  }, [applySnapshot, notify])
  useEffect(() => {
    void listRequests().then(setHistory).catch(() => {})
    const id = new URLSearchParams(window.location.search).get('request')
    if (id) void loadRequest(id)
  }, [loadRequest])
  const decide = async (ref: string, decision: 'approved' | 'rejected') => {
    try {
      await approve(requestId, { baseVersion: version, decisions: [{ targetType: 'item', ref, action: decision === 'approved' ? 'approve' : 'reject' }] })
      await applySnapshot(requestId)
      notify(`${ref} ${decision}`)
    } catch (error) { notify(error instanceof Error ? error.message : 'The decision could not be saved.') }
  }
  const beginEdit = (item: Item) => { setSelected(item.ref); setEditRef(item.ref); setEditText(item.statement) }
  const saveEdit = async () => {
    if (!editRef || !editText.trim()) return
    try {
      await approve(requestId, { baseVersion: version, decisions: [{ targetType: 'item', ref: editRef, action: 'edit', edits: { statement: editText.trim() } }] })
      await applySnapshot(requestId)
      setEditRef(null)
      notify(`${editRef} updated`)
    } catch (error) { notify(error instanceof Error ? error.message : 'The edit could not be saved.') }
  }
  const refreshBrief = async () => {
    try {
      const snapshot = await applySnapshot(requestId)
      setSelectedVersion(Math.max(snapshot.currentVersion, 1))
      setTab('Brief')
      notify(snapshot.currentVersion > 0 ? `Version ${snapshot.currentVersion} is ready.` : 'Approve at least one item to create a version.')
    } catch (error) { notify(error instanceof Error ? error.message : 'Could not refresh the brief.') }
  }
  const createVersion = () => { void refreshBrief() }
  const analyzeReply = async () => {
    if (!replyText.trim()) return
    setReplyAnalyzing(true)
    setReplyStatus('Submitting reply…')
    const startedAt = Date.now()
    try {
      const created = await postReply(requestId, replyText)
      const run = await waitForRun(created.runId, {
        onTick: (current) => {
          const elapsed = Math.round((Date.now() - startedAt) / 1000)
          const latest = current.steps[current.steps.length - 1]
          const detail = latest ? ` · ${agentLabels[latest.agent] ?? latest.agent}${latest.tool ? ` · ${latest.tool}` : ''}` : ''
          setReplyStatus(`Analyzing reply — ${elapsed}s${detail}`)
        },
      })
      const snapshot = await applySnapshot(requestId)
      setReplySourceText(replyText)
      setReplyAnalyzing(false)
      setReplyOpen(false)
      setTab('Ledger')
      const pendingCount = snapshot.proposals.filter((proposal) => proposal.state === 'pending').length
      notify(run.state === 'succeeded'
        ? `${pendingCount} proposed change${pendingCount === 1 ? '' : 's'} are ready to review.`
        : 'Reply analysis finished with warnings — check the Activity tab.')
    } catch (error) {
      setReplyAnalyzing(false)
      setReplyStatus('')
      const friendly = error instanceof ApiClientError
        ? error.code === 'NO_APPROVED_VERSION'
          ? 'Approve items and create a brief version before sending a client reply.'
          : error.code === 'RUN_IN_PROGRESS'
            ? 'An analysis is already running — wait for it to finish, then try again.'
            : error.message
        : error instanceof Error ? error.message : 'The reply could not be analyzed.'
      notify(friendly)
    }
  }
  const decideProposal = async (id: number, state: Proposal['state'], edits?: { statement?: string }) => {
    const proposal = proposals.find((entry) => entry.id === id)
    if (!proposal) return
    const action = state === 'approved'
      ? (proposal.kind === 'conflict' || proposal.kind === 'repeat' ? 'acknowledge' : 'approve')
      : state === 'rejected' ? 'reject' : 'edit'
    try {
      await approve(requestId, { baseVersion: version, decisions: [{ targetType: 'proposal', id, action, edits }] })
      await applySnapshot(requestId)
      notify(`Proposal ${state === 'approved' ? 'approved' : state === 'rejected' ? 'rejected' : 'updated'}`)
    } catch (error) { notify(error instanceof Error ? error.message : 'The proposal decision could not be saved.') }
  }
  const createReplyVersion = () => { void refreshBrief() }
  const retryAnalysis = async () => {
    try {
      const created = await retryRun(requestId)
      setLatestRunId(created.runId)
      notify('Retry started — watch the Activity tab.')
    } catch (error) { notify(error instanceof Error ? error.message : 'The retry could not be started.') }
  }
  const copyText = (value: string) => { void navigator.clipboard?.writeText(value); setCopied(true); notify('Copied to clipboard'); window.setTimeout(() => setCopied(false), 1500) }
  useEffect(() => { const onKey = (event: KeyboardEvent) => { const target = event.target as HTMLElement; const typing = target.matches('textarea,input,[contenteditable="true"]'); if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setPaletteOpen((open) => !open) } else if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !requestReady) { event.preventDefault(); startAnalyze() } else if (event.key === 'Escape') { setReplyOpen(false); setPaletteOpen(false) } else if (requestReady && !typing && ['j', 'k'].includes(event.key.toLowerCase())) { const index = items.findIndex((item) => item.ref === selected); const next = Math.max(0, Math.min(items.length - 1, index + (event.key.toLowerCase() === 'j' ? 1 : -1))); setSelected(items[next]?.ref ?? null) } else if (requestReady && !typing && event.key.toLowerCase() === 'a' && selected) decide(selected, 'approved') }; window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey) })

  const content = analyzing ? <PipelineView runId={pendingRun?.runId ?? ''} onComplete={completeAnalyze}/> : !requestReady ? <motion.section className="home-content" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .45, ease: ease.out }}><div className="hero-mark"><span className="mark-icon"><Layers3 size={20}/></span><span>briefready.</span><Sparkles size={13} aria-hidden="true"/><span className="beta-pill">EARLY ACCESS</span></div><h1>turn a client message<br className="desktop-break"/> into a <mark>clear brief.</mark></h1><p className="tagline">no quote, no claim.</p><motion.div className="composer-card glass" animate={text ? { y: -2, boxShadow: '0 16px 42px rgba(0,0,0,.09)' } : { y: 0 }} transition={spring.smooth}><div className="composer-label"><span><span className="source-dot"/> CLIENT REQUEST</span><CharacterRing value={text.length}/></div><textarea value={text} onChange={(event) => setText(event.target.value.slice(0, 6000))} onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') startAnalyze() }} placeholder="Paste the client's message here" aria-label="Client request"/><div className="composer-bottom"><button className="sample-button" onClick={loadSample}><Sparkles size={14}/> Use sample request</button><span className="shortcut"><Command size={12}/> Enter to analyze</span></div><div className="composer-footer"><span><ShieldCheck size={14}/> Text is sent to an AI provider. Remove passwords and personal details first.</span><button className="analyze-button" disabled={!text.trim() || text.length > 6000} onClick={startAnalyze}><Sparkles size={16}/> Analyze request <ArrowRight size={15}/></button></div></motion.div><div className="feature-row"><div className="feature"><span className="feature-icon blue"><ListChecks size={18}/></span><div><strong>Evidence ledger</strong><p>Every requirement traced to its source.</p></div></div><div className="feature"><span className="feature-icon orange"><Activity size={18}/></span><div><strong>Cost-of-guessing</strong><p>Know what to clarify first.</p></div></div><div className="feature"><span className="feature-icon green"><Send size={18}/></span><div><strong>Safe client replies</strong><p>Ask clearly, without overpromising.</p></div></div></div></motion.section> : <WorkspaceContent tab={tab} setTab={setTab} items={items} setItems={setItems} filteredItems={filteredItems} filter={filter} setFilter={setFilter} selected={selected} setSelected={setSelected} activeItem={activeItem} pending={pending} reviewed={reviewed} onDecide={decide} onEdit={beginEdit} editRef={editRef} editText={editText} setEditText={setEditText} saveEdit={saveEdit} cancelEdit={() => setEditRef(null)} versions={version} selectedVersion={selectedVersion} setSelectedVersion={setSelectedVersion} compare={compare} setCompare={setCompare} onCopy={copyText} copied={copied} proposals={proposals} decideProposal={decideProposal} onReply={() => setReplyOpen(true)} onCreateVersion={createVersion} onCreateReplyVersion={createReplyVersion} sources={sources} replySourceText={replySourceText} briefSnapshots={briefSnapshots} questions={questions} onApproveAll={async () => { try { await approve(requestId, { baseVersion: version, approveAll: true, decisions: [] }); await applySnapshot(requestId); notify('All items approved') } catch (error) { notify(error instanceof Error ? error.message : 'Could not approve all items.') } }} activityRunId={latestRunId} onRetryRun={retryAnalysis} title={requestTitle} inspectorOpen={inspectorOpen} setInspectorOpen={setInspectorOpen} />

  return <main className={`app-shell has-sidebar ${dark ? 'theme-dark' : ''} ${requestReady ? 'has-workspace' : ''}`}><div className="aurora" aria-hidden="true"><i/><i/><i/></div><header className="topbar glass"><button className="brand-mini" onClick={() => { setRequestReady(false); setAnalyzing(false); setText('') }} aria-label="BriefReady home"><span className="mini-mark"><Layers3 size={16}/></span><span>briefready.</span><Sparkles size={13} aria-hidden="true"/></button>{requestReady && <><span className="toolbar-separator"/><span className="toolbar-title">{requestTitle || 'Untitled request'}</span><div className="toolbar-status"><i className={analyzing ? 'running' : 'done'}/>{analyzing ? 'Running' : 'Ready'}</div></>}<div className="toolbar-actions"><button className="search-trigger" onClick={() => setPaletteOpen(true)}><Search size={15}/><span>Search</span><kbd>⌘ K</kbd></button><IconButton title="Toggle theme" onClick={() => setDark(!dark)}>{dark ? <Sun size={17}/> : <Moon size={17}/>}</IconButton><IconButton title="Settings" onClick={() => notify('Settings are not available yet.')}><Settings2 size={17}/></IconButton></div></header>
    <aside className="sidebar"><button className="new-request-button" onClick={() => { setRequestReady(false); setItems([]); setQuestions([]); setProposals([]); setSources([]); setVersion(0); setPendingRun(null); setRequestId(''); setText('') }}><Plus size={16}/> New request</button><div className="side-section-label history-heading">CHAT HISTORY <MoreHorizontal size={15}/></div><div className="history-list" aria-label="Chat history">{history.length === 0 && <div className="history-empty"><History size={16} aria-hidden="true"/><span>No saved requests yet.</span></div>}{history.map((entry) => <button key={entry.id} className={`request-side-item ${entry.id === requestId ? 'active' : ''}`} aria-current={entry.id === requestId ? 'page' : undefined} onClick={() => entry.id !== requestId && void loadRequest(entry.id)}><span className="request-side-icon"><FileText size={16}/></span><span className="request-side-copy"><strong>{entry.title}</strong><small>{entry.currentVersion > 0 ? `Version ${entry.currentVersion}` : 'Draft'}</small></span><span className="version-mini">{entry.currentVersion > 0 ? `V${entry.currentVersion}` : 'Draft'}</span></button>)}</div>{requestReady && <><div className="side-section-label timeline-label">VERSIONS <span>{version}</span></div><div className="version-timeline">{version ? Array.from({ length: version }, (_, index) => <button className="timeline-entry" key={index} onClick={() => { setSelectedVersion(index + 1); setTab('Brief') }}><i className={selectedVersion === index + 1 ? 'current' : ''}/><span>Version {index + 1}</span><small>{index === 0 ? 'Just now' : 'Today'}</small></button>) : <p className="timeline-empty">Your approved briefs will appear here.</p>}</div></>}</aside>
    <div className={`main-frame ${requestReady ? '' : 'main-home'}`}><div className="main-scroll">{analyzing ? <div className="pipeline-wrap">{content}</div> : content}</div></div>
    {requestReady && <nav className="mobile-tabs" aria-label="Workspace tabs">{tabs.map((name) => <button key={name} className={tab === name ? 'active' : ''} onClick={() => setTab(name)}>{name === 'Ledger' ? <ListChecks size={18}/> : name === 'Questions' ? <CircleHelp size={18}/> : name === 'Brief' ? <FileText size={18}/> : <Activity size={18}/>}<span>{name}</span></button>)}</nav>}
    <AnimatePresence>{replyOpen && <motion.div className="sheet-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setReplyOpen(false)}><motion.section className="reply-sheet glass" role="dialog" aria-modal="true" aria-labelledby="reply-title" initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 30, opacity: 0 }} transition={spring.gentle} onClick={(event) => event.stopPropagation()}><div className="sheet-grabber"/><div className="sheet-head"><div><div className="eyebrow">S2 · CLIENT REPLY</div><h2 id="reply-title">Add client reply</h2><p>We’ll compare their words with the current brief.</p></div><IconButton title="Close" onClick={() => setReplyOpen(false)}><X size={17}/></IconButton></div><textarea value={replyText} maxLength={6000} onChange={(event) => setReplyText(event.target.value)} aria-label="Client reply"/><div className="reply-sheet-actions"><button className="sample-button" onClick={() => setReplyText(sampleReply)}><Sparkles size={14}/> Use sample reply</button><button className="analyze-button" disabled={replyAnalyzing || !replyText.trim()} onClick={analyzeReply}>{replyAnalyzing ? <><LoaderCircle size={16} className="spin"/> Analyzing reply</> : <><Sparkles size={16}/> Analyze reply <ArrowRight size={15}/></>}</button></div>{replyAnalyzing && <div className="reply-progress"><span>{replyStatus || 'Analyzing reply…'}</span><motion.i animate={{ width: ['12%', '72%', '100%'] }} transition={{ duration: 2.5 }}/><span className="reply-progress-note">This can take a few minutes — you can close this and check the Activity tab.</span></div>}</motion.section></motion.div>}</AnimatePresence>
    <AnimatePresence>{paletteOpen && <motion.div className="sheet-backdrop palette-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setPaletteOpen(false)}><motion.div className="command-palette glass" role="dialog" aria-modal="true" aria-label="Command palette" initial={{ opacity: 0, scale: .96, y: -8 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: .98 }} transition={spring.snappy} onClick={(event) => event.stopPropagation()}><div className="palette-search"><Search size={17}/><input autoFocus placeholder="Search or jump to…" aria-label="Search commands"/><kbd>ESC</kbd></div><div className="palette-label">SUGGESTED ACTIONS</div>{[{ icon: Plus, label: 'New request', action: () => { setRequestReady(false); setPaletteOpen(false) } }, { icon: ListChecks, label: 'Go to Ledger', action: () => { setTab('Ledger'); setPaletteOpen(false) } }, { icon: CircleHelp, label: 'Questions', action: () => { setTab('Questions'); setPaletteOpen(false) } }, { icon: FileText, label: 'Brief', action: () => { setTab('Brief'); setPaletteOpen(false) } }, { icon: Activity, label: 'Activity', action: () => { setTab('Activity'); setPaletteOpen(false) } }, { icon: dark ? Sun : Moon, label: 'Toggle theme', action: () => { setDark(!dark); setPaletteOpen(false) } }, { icon: Sparkles, label: 'Load sample request', action: () => { setPaletteOpen(false); void loadSample() } }].map(({ icon: Icon, label, action }) => <button className="palette-action" key={label} onClick={action}><Icon size={16}/>{label}<ArrowRight size={13}/></button>)}<div className="palette-footer"><span><kbd>↑</kbd><kbd>↓</kbd> to navigate</span><span><kbd>↵</kbd> to select</span></div></motion.div></motion.div>}</AnimatePresence>
    <AnimatePresence>{toast && <motion.div className="toast glass" role="status" aria-live="polite" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }} transition={spring.smooth}><Check size={15}/>{toast}</motion.div>}</AnimatePresence>
    </main>
}

function WorkspaceContent({ tab, setTab, items, setItems, filteredItems, filter, setFilter, selected, setSelected, activeItem, pending, reviewed, onDecide, onEdit, editRef, editText, setEditText, saveEdit, cancelEdit, versions, selectedVersion, setSelectedVersion, compare, setCompare, onCopy, copied, proposals, decideProposal, onReply, onCreateVersion, onCreateReplyVersion, sources, replySourceText, briefSnapshots, questions, onApproveAll, activityRunId, onRetryRun, title, inspectorOpen, setInspectorOpen }: any) {
  const reduceMotion = useReducedMotion()
  return <motion.div className="workspace-content" key={tab} initial={{ opacity: 0, y: 6, scale: .995 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduceMotion ? .12 : dur.base, ease: ease.out }}><div className="large-title-row"><div><div className="eyebrow">CLIENT PROJECT <span>·</span> LAST UPDATED JUST NOW</div><h1>{title || 'Untitled request'}</h1></div><button className="collapse-inspector" onClick={() => setInspectorOpen(!inspectorOpen)} title="Toggle details panel"><PanelLeftClose size={16}/></button></div><div className="segmented" role="tablist" aria-label="Workspace views">{tabs.map((name) => <button key={name} role="tab" aria-selected={tab === name} className={tab === name ? 'active' : ''} onClick={() => setTab(name)}>{name}{name === 'Ledger' && pending > 0 && <span className="tab-count">{pending}</span>}</button>)}</div>{tab === 'Ledger' ? <div className={`ledger-layout ${inspectorOpen ? '' : 'inspector-hidden'}`}><section className="ledger-center">{proposals.length > 0 && <div className="proposal-section"><div className="proposal-heading"><div><div className="eyebrow">CLIENT REPLY · S2</div><h2>Proposed changes <span>{proposals.filter((p: Proposal) => p.state === 'pending').length}</span></h2></div><button className="subtle-button" onClick={() => onCopy(replySourceText)}><Copy size={14}/> Copy reply</button></div><div className="proposal-list">{proposals.map((proposal: Proposal) => <article key={proposal.id} className={`proposal-card ${proposal.state !== 'pending' ? 'resolved' : ''}`}><div className="proposal-type"><span>{proposal.kind === 'add_item' ? 'ADD' : proposal.kind === 'conflict' ? 'CONFLICT' : proposal.kind === 'repeat' ? 'REPEAT' : 'CHANGE'}</span><span className="proposal-ref">{proposal.ref}</span></div><div className="proposal-before-after"><div><small>BEFORE</small><StatusBadge status={proposal.before!.status}/><p>{proposal.before!.statement}</p></div><ArrowRight size={17}/><div><small>AFTER</small><StatusBadge status={proposal.after!.status}/><p>{proposal.after!.statement}</p></div></div><blockquote>“{proposal.quote}” <span>· S2</span></blockquote><p className="proposal-reason">{proposal.rationale}</p><div className="proposal-actions">{proposal.state === 'pending' ? <><button className="mini-primary" onClick={() => decideProposal(proposal.id, 'approved')}><Check size={14}/> Approve</button><button className="mini-secondary" onClick={() => { const next = window.prompt('Edit the proposed statement', proposal.after?.statement ?? ''); if (next?.trim()) void decideProposal(proposal.id, 'edited', { statement: next.trim() }) }}>Edit</button><button className="mini-plain danger" onClick={() => decideProposal(proposal.id, 'rejected')}>Reject</button></> : <span className="resolved-label"><Check size={13}/> {proposal.state}</span>}</div></article>)}</div><div className="proposal-create"><span>Version 1 and the original message are never changed.</span><button className="analyze-button" disabled={!proposals.some((p: Proposal) => p.state === 'approved' || p.state === 'edited')} onClick={onCreateReplyVersion}>Create Version 2 <ArrowRight size={15}/></button></div></div>}
      <div className="source-panel"><div className="panel-heading"><div className="source-label"><span className="source-dot"/> S1 <span>·</span> Client request</div><button className="text-button" onClick={() => onCopy(sources.find((source: Source) => source.label === 'S1')?.text ?? sampleRequest)}><Copy size={13}/> Copy source</button></div><SourceText text={sources.find((source: Source) => source.label === 'S1')?.text ?? sampleRequest} items={items} selected={selected} onSelect={setSelected}/><div className="source-foot"><span><ShieldCheck size={13}/> Quotes are matched to the original request</span><span>6 references</span></div></div>
      {versions === 0 && <div className="ledger-toolbar"><div className="filter-list"><button className={`filter-chip ${filter === 'All' ? 'selected' : ''}`} onClick={() => setFilter('All')}>All <span>{items.length}</span></button>{(['Confirmed', 'Unclear', 'Missing', 'Excluded'] as Status[]).map((status) => <button className={`filter-chip ${filter === status ? 'selected' : ''}`} key={status} onClick={() => setFilter(filter === status ? 'All' : status)}>{status} <span>{items.filter((i: Item) => i.status === status).length}</span></button>)}</div><button className="approve-all" onClick={onApproveAll}><CheckCheck size={14}/> Approve all</button></div>}
      <div className="ledger-list">{filteredItems.map((item: Item, index: number) => <motion.article key={item.ref} className={`ledger-row ${selected === item.ref ? 'selected' : ''} ${item.reviewState === 'rejected' ? 'rejected-row' : ''}`} initial={{ opacity: 0, y: reduceMotion ? 0 : 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * stagger }} onClick={() => setSelected(item.ref)}><span className="row-status-bar" style={{ background: statusColors[item.status] }}/><div className="row-ref">{item.ref}</div><div className="row-main"><div className="row-title"><strong>{item.statement}</strong><StatusBadge status={item.status}/>{item.reviewState === 'approved' ? <Check size={14} className="review-icon approved"/> : item.reviewState === 'edited' ? <Settings2 size={13} className="review-icon"/> : item.reviewState === 'rejected' ? <X size={14} className="review-icon rejected"/> : <span className="pending-dot" title="Pending review"/>}</div>{item.flags.includes('blocked') ? <p className="blocked-note"><TriangleAlert size={13}/> Needs your attention: the quote doesn&apos;t support this statement.</p> : <p className={`row-quote ${item.quote ? '' : 'missing'}`}>{item.quote ? `“${item.quote}”` : `Not in the request · ${item.rationale}`}</p>}</div>{item.risk && <div className={`risk-chip ${riskLabel(item.risk.total).toLowerCase()}`}><span>{item.risk.total}</span><i/> {riskLabel(item.risk.total)}</div>}<div className="row-actions" onClick={(event) => event.stopPropagation()}>{item.reviewState === 'pending' && !item.flags.includes('blocked') && <><IconButton title="Approve" onClick={() => onDecide(item.ref, 'approved')}><Check size={15}/></IconButton><IconButton title="Edit" onClick={() => onEdit(item)}><Settings2 size={14}/></IconButton><IconButton title="Reject" onClick={() => onDecide(item.ref, 'rejected')}><X size={15}/></IconButton></>}</div>{editRef === item.ref && <div className="inline-edit" onClick={(event) => event.stopPropagation()}><input value={editText} onChange={(event) => setEditText(event.target.value)} aria-label="Edit requirement" autoFocus/><button onClick={saveEdit}>Save</button><button onClick={cancelEdit}>Cancel</button></div>}</motion.article>)}</div></section>{inspectorOpen && <aside className="inspector glass">{activeItem ? <Inspector item={activeItem} onClose={() => setSelected(null)} onEdit={() => onEdit(activeItem)}/> : <div className="inspector-empty"><span><FileText size={20}/></span><strong>Select a requirement</strong><p>Choose an item from the ledger to see its evidence and risk details.</p></div>}</aside>}</div> : tab === 'Questions' ? <QuestionList questions={questions} items={items} onCopy={onCopy} onReply={versions > 0 ? onReply : undefined}/> : tab === 'Brief' ? <BriefDocument items={briefSnapshots[selectedVersion] ?? items} version={selectedVersion} compare={compare} setCompare={setCompare} onCopy={() => onCopy('Project brief copied')}/> : <ActivityView runId={activityRunId} onRetry={onRetryRun}/>}{tab === 'Ledger' && pending > 0 && <div className="sticky-review"><div className="review-progress"><strong>{reviewed} of {items.length} reviewed</strong><span><i style={{ width: `${(reviewed / items.length) * 100}%` }}/></span></div><button className="analyze-button" disabled={pending > 0} onClick={onCreateVersion}>Create Version 1 <ArrowRight size={15}/></button><span className="review-hint">Approve or reject items to continue</span></div>}{tab === 'Ledger' && versions === 0 && pending === 0 && <div className="sticky-review"><div className="review-progress"><strong>{reviewed} of {items.length} reviewed</strong><span><i style={{ width: '100%' }}/></span></div><button className="analyze-button" onClick={onCreateVersion}>Create Version 1 <ArrowRight size={15}/></button></div>}{tab === 'Ledger' && versions > 0 && <div className="add-reply-bar"><span><CheckCheck size={15}/> Version {versions} is frozen. Ready to capture what changed?</span><button className="mini-primary" onClick={onReply}><Plus size={14}/> Add client reply</button></div>}</motion.div>
}

function Inspector({ item, onClose, onEdit }: { item: Item; onClose: () => void; onEdit: () => void }) {
  return <motion.div key={item.ref} className="inspector-inner" initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} transition={spring.gentle}><div className="inspector-top"><div><span className="eyebrow">REQUIREMENT DETAILS</span><div className="inspector-ref">{item.ref} <span>·</span> Revision {item.revision}</div></div><IconButton title="Close details" onClick={onClose}><X size={15}/></IconButton></div><StatusBadge status={item.status}/><h2>{item.statement}</h2><div className="category-tag">{item.category}</div><div className="inspector-section"><div className="inspector-label">VERIFIED QUOTE</div><blockquote className="verified-quote">{item.quote ? `“${item.quote}”` : item.rationale}</blockquote><small>{item.sourceLabel ? `Verified in ${item.sourceLabel} · characters ${item.start} to ${item.end}` : 'Not present in the request'}</small></div><div className="inspector-section"><div className="inspector-label">WHY THIS STATUS</div><p>{item.rationale}</p></div>{item.risk && <div className="inspector-section risk-section"><div className="inspector-label">COST OF GUESSING</div><div className="risk-summary"><RiskRing score={item.risk.total} band={item.risk.band}/><div><strong>{item.risk.band} risk</strong><small>{item.risk.total} of 8 points</small></div></div>{(['s', 't', 'c', 'd'] as const).map((key, index) => <div className="risk-dimension" key={key}><div className="dimension-head"><span>{['Scope', 'Schedule', 'Commercial', 'Dependency'][index]}</span><span>{item.risk![key]}/2</span></div><div className="dimension-track"><i style={{ width: `${item.risk![key] * 50}%` }}/></div><small>{item.risk!.reasons[key]}</small></div>)}</div>}{item.flags.length > 0 && <div className="inspector-section"><div className="inspector-label">FLAGS</div>{item.flags.map((flag) => <div className="flag-explanation" key={flag}><TriangleAlert size={14}/><span>{flag.replaceAll('_', ' ')}</span></div>)}</div>}<div className="inspector-section"><div className="inspector-label">RELATED ITEMS</div><div className="related-items">{(item.related.length ? item.related : ['None']).map((ref) => <span key={ref}>{ref}</span>)}</div></div><div className="inspector-section history-section"><div className="inspector-label"><History size={13}/> HISTORY</div><div className="history-entry"><i/><div><strong>{item.createdBy}</strong><p>Added from client request · just now</p></div></div></div><button className="inspector-edit" onClick={onEdit}><Settings2 size={14}/> Edit requirement</button></motion.div>
}
function ActivityView({ runId, onRetry }: { runId: string | null; onRetry: () => void }) {
  const [run, setRun] = useState<Awaited<ReturnType<typeof getRun>> | null>(null)
  useEffect(() => {
    if (!runId) { setRun(null); return }
    let cancelled = false
    const tick = async () => {
      try {
        const current = await getRun(runId)
        if (!cancelled) setRun(current)
      } catch { /* keep last known state */ }
    }
    void tick()
    const timer = window.setInterval(() => void tick(), 3000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [runId])
  if (!runId) {
    return <section className="activity-page"><div className="section-heading"><div><div className="eyebrow">RUN HISTORY</div><h2>Activity</h2><p>A clear record of what was checked and when.</p></div></div><article className="activity-card"><p className="paper-none">No analysis has run for this request yet.</p></article></section>
  }
  const stateLabel = run?.state === 'running' ? 'Running' : run?.state === 'succeeded' ? 'Completed' : run?.state === 'partial' ? 'Partially completed' : 'Failed'
  const engineLabel = run?.engine === 'rules' ? 'rules engine' : run?.provider ? `${run.provider}/${run.model ?? ''}` : 'AI'
  const retryable = run && run.state !== 'running' && (run.state === 'failed' || run.state === 'partial')
  return <section className="activity-page"><div className="section-heading"><div><div className="eyebrow">RUN HISTORY</div><h2>Activity</h2><p>A clear record of what was checked and when.</p></div></div><article className="activity-card"><div className="activity-card-head"><span className={`run-complete ${run?.state === 'failed' ? 'run-failed' : ''}`}>{run?.state === 'running' ? <LoaderCircle size={13} className="spin"/> : run?.state === 'succeeded' ? <Check size={13}/> : <TriangleAlert size={13}/>} {stateLabel}</span><span>{run?.trigger === 'reply' ? 'Client reply analysis' : run?.trigger === 'retry' ? 'Retry' : 'Initial request analysis'}</span><small>{run ? `${run.toolCalls} tool calls · ${run.tokens.toLocaleString()} tokens · ${engineLabel}` : 'Loading…'}</small><ChevronDown size={15}/></div>{run?.rootCause && <p className="proposal-reason"><TriangleAlert size={13}/> {run.rootCause.hint}</p>}{retryable && <button className="mini-primary" onClick={onRetry}><ArrowRight size={14}/> Retry analysis</button>}<div className="activity-steps">{(run?.steps ?? []).map((step) => <div className="activity-step" key={step.seq}><span className={`activity-node ${step.status !== 'ok' ? 'retry' : ''}`}>{step.status !== 'ok' ? <TriangleAlert size={12}/> : step.kind === 'retry' ? <ArrowRight size={12}/> : <Check size={12}/>}</span><span>{agentLabels[step.agent] ?? step.agent}{step.tool ? ` · ${step.tool}` : ` · ${step.kind}`}{step.note ? ` · ${step.note.slice(0, 80)}` : ''}</span><small>{step.durationMs} ms</small></div>)}</div></article></section>
}
