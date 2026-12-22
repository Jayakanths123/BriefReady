import type { AgentRun, AgentStep, Item, Proposal, Question, RequestSnapshot, Source } from './types'

export class ApiClientError extends Error {
  constructor(message: string, public readonly status?: number, public readonly code?: string) {
    super(message)
    this.name = 'ApiClientError'
  }
}

type ServerItem = Omit<Item, 'start' | 'end'> & { startOffset: number | null; endOffset: number | null }
type ServerProposal = {
  id: number
  kind: Proposal['kind']
  ref: string | null
  payload: {
    before?: { statement?: string; status?: Item['status']; quote?: string | null }
    after?: { statement?: string; status?: Item['status']; category?: Item['category']; quote?: string | null; source_label?: string; start_offset?: number; end_offset?: number }
    description?: string
  }
  sourceLabel: string
  quote: string
  startOffset: number
  endOffset: number
  rationale: string
  baseVersion: number
  state: Proposal['state']
}
type ServerSnapshot = Omit<RequestSnapshot, 'items' | 'proposals' | 'versions' | 'activeRun'> & {
  request: { id: string; title: string; currentVersion: number; createdAt: string }
  items: ServerItem[]
  proposals: ServerProposal[]
  versions: { version: number; markdown: string; snapshot: unknown; createdAt: string }[]
  currentVersion: number
  activeRun: (Omit<AgentRun, 'tokens' | 'steps'> & { inputTokens: number; outputTokens: number }) | null
}
type ServerRun = Omit<AgentRun, 'tokens' | 'steps'> & {
  tokens: number
  inputTokens: number
  outputTokens: number
  engine?: string
  provider?: string | null
  model?: string | null
  rootCause: { code: string; hint: string; provider: string; model: string } | null
  steps: (Omit<AgentStep, 'status' | 'note'> & {
    argsSummary: string | null
    resultStatus: 'ok' | 'error' | 'rejected'
    errorCode: string | null
  })[]
}

const MAX_ATTEMPTS = 5
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(path, {
        ...init,
        headers: { 'content-type': 'application/json', ...init?.headers },
      })
      if (response.ok) {
        if (response.status === 204) return undefined as T
        return (await response.json()) as T
      }
      const body = await response.json().catch(() => null)
      const message = body?.error?.message ?? `Request failed (${response.status})`
      const retryable = response.status === 429 || response.status >= 500
      if (!retryable || attempt === MAX_ATTEMPTS - 1) {
        throw new ApiClientError(message, response.status, body?.error?.code)
      }
      lastError = new ApiClientError(message, response.status, body?.error?.code)
    } catch (error) {
      if (error instanceof ApiClientError) throw error
      lastError = error
    }
    await sleep(400 * 2 ** attempt)
  }
  if (lastError instanceof ApiClientError) throw lastError
  throw new ApiClientError(
    lastError instanceof Error ? lastError.message : 'The API is unavailable. Try again.',
  )
}

function mapItem(item: ServerItem): Item {
  const { startOffset, endOffset, ...rest } = item
  return { ...rest, start: startOffset, end: endOffset }
}

function mapProposal(proposal: ServerProposal): Proposal {
  const payload = proposal.payload ?? {}
  const after = payload.after
  const before = payload.before
  return {
    id: proposal.id,
    kind: proposal.kind,
    ref: proposal.ref,
    before: {
      statement: before?.statement ?? (proposal.kind === 'add_item' ? 'New requirement' : 'Existing requirement'),
      status: before?.status ?? 'Unclear',
    },
    after: after
      ? {
          statement: after.statement ?? '',
          status: after.status ?? 'Confirmed',
          category: after.category ?? 'other',
        }
      : before?.statement
        ? { statement: before.statement, status: before.status ?? 'Unclear', category: 'other' }
        : undefined,
    description: payload.description,
    sourceLabel: proposal.sourceLabel,
    quote: proposal.quote,
    start: proposal.startOffset,
    end: proposal.endOffset,
    rationale: proposal.rationale,
    baseVersion: proposal.baseVersion,
    state: proposal.state,
  }
}

function mapSnapshot(snapshot: ServerSnapshot): RequestSnapshot {
  const run = snapshot.activeRun
  return {
    id: snapshot.request.id,
    title: snapshot.request.title,
    currentVersion: snapshot.currentVersion,
    sources: snapshot.sources.map((source) => ({
      label: source.label,
      kind: source.kind,
      text: source.text,
      createdAt: source.createdAt,
    })),
    items: snapshot.items.map(mapItem),
    proposals: snapshot.proposals.map(mapProposal),
    questions: snapshot.questions.map((question) => ({
      ref: question.ref,
      text: question.text,
      rank: question.rank,
      total: question.total,
      band: question.band,
    })),
    versions: snapshot.versions.map((version) => {
      const stored = (version.snapshot ?? {}) as { approvedItems?: ServerItem[] }
      return {
        version: version.version,
        markdown: version.markdown,
        createdAt: version.createdAt,
        snapshot: (stored.approvedItems ?? []).map(mapItem),
      }
    }),
    activeRun: run
      ? {
          id: run.id,
          trigger: run.trigger,
          state: run.state,
          fallbackUsed: run.fallbackUsed,
          toolCalls: run.toolCalls,
          tokens: run.inputTokens + run.outputTokens,
          steps: [],
        }
      : null,
    injectionSuspected: snapshot.injectionSuspected,
  }
}

function mapRun(run: ServerRun): AgentRun & { engine?: string; provider?: string | null; model?: string | null; rootCause?: { code: string; hint: string } | null; tokens: number } {
  return {
    id: run.id,
    trigger: run.trigger,
    state: run.state,
    fallbackUsed: run.fallbackUsed,
    toolCalls: run.toolCalls,
    tokens: run.tokens,
    engine: run.engine,
    provider: run.provider,
    model: run.model,
    rootCause: run.rootCause,
    steps: run.steps.map((step) => ({
      seq: step.seq,
      agent: step.agent as AgentStep['agent'],
      kind: step.kind,
      tool: step.tool ?? undefined,
      status: step.resultStatus,
      errorCode: step.errorCode ?? undefined,
      durationMs: step.durationMs,
      note: step.argsSummary ?? undefined,
    })),
  }
}

export async function createRequest(text: string): Promise<{ requestId: string; runId: string }> {
  return call('/api/requests', { method: 'POST', body: JSON.stringify({ text }) })
}

export async function listRequests(): Promise<{ id: string; title: string; currentVersion: number; createdAt?: string }[]> {
  const result = await call<{ requests: { id: string; title: string; currentVersion: number; createdAt: string }[] }>('/api/requests')
  return result.requests
}

export async function getRequest(id: string): Promise<RequestSnapshot> {
  return mapSnapshot(await call<ServerSnapshot>(`/api/requests/${id}`))
}

export async function deleteRequest(id: string): Promise<void> {
  await call(`/api/requests/${id}`, { method: 'DELETE' })
}

export async function getRun(runId: string) {
  return mapRun(await call<ServerRun>(`/api/runs/${runId}`))
}

export async function waitForRun(
  runId: string,
  options: { intervalMs?: number; timeoutMs?: number; onTick?: (run: AgentRun) => void } = {},
) {
  const interval = options.intervalMs ?? 2500
  const deadline = Date.now() + (options.timeoutMs ?? 8 * 60 * 1000)
  for (;;) {
    const run = await getRun(runId)
    options.onTick?.(run)
    if (run.state !== 'running' || Date.now() > deadline) return run
    await sleep(interval)
  }
}

export async function postReply(id: string, text: string): Promise<{ sourceLabel: string; runId: string }> {
  return call(`/api/requests/${id}/replies`, { method: 'POST', body: JSON.stringify({ text }) })
}

export async function retryRun(id: string): Promise<{ runId: string }> {
  return call(`/api/requests/${id}/runs/retry`, { method: 'POST' })
}

export async function getItemHistory(id: string, ref: string): Promise<Item[]> {
  const result = await call<{ items: ServerItem[] }>(`/api/requests/${id}/items/${ref}/history`)
  return result.items.map(mapItem)
}

export type ApprovalDecision = {
  targetType: 'item' | 'proposal'
  ref?: string
  id?: number
  action: 'approve' | 'edit' | 'reject' | 'acknowledge'
  edits?: { statement?: string; status?: Item['status']; category?: Item['category'] }
}

export async function approve(
  id: string,
  payload: { baseVersion: number; approveAll?: boolean; decisions: ApprovalDecision[] },
): Promise<{ version: number; brief: string }> {
  return call(`/api/requests/${id}/approve`, {
    method: 'POST',
    body: JSON.stringify({ baseVersion: payload.baseVersion, approveAll: payload.approveAll ?? false, decisions: payload.decisions }),
  })
}

export async function getBrief(id: string, version?: number): Promise<{ version: number; markdown: string; snapshot: { approvedItems?: Item[] }; createdAt: string }> {
  return call(`/api/requests/${id}/brief${version ? `?version=${version}` : ''}`)
}

export async function getQuestions(id: string) {
  return call<{ questions: Question[]; copyAllText: string }>(`/api/requests/${id}/questions`)
}

export const updateItem = (items: Item[], ref: string, update: Partial<Item>) =>
  items.map((item) => (item.ref === ref ? { ...item, ...update } : item))
