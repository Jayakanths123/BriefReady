export type Status = 'Confirmed' | 'Unclear' | 'Missing' | 'Excluded'
export type ReviewState = 'pending' | 'edited' | 'approved' | 'rejected'
export type Category = 'functional' | 'design' | 'schedule' | 'commercial' | 'technical' | 'content' | 'acceptance' | 'integration' | 'other'
export type Flag = 'multiple_occurrences' | 'normalized_match' | 'weak_support' | 'unsupported' | 'unverified' | 'blocked' | 'negation_conflict' | 'condition_conflict' | 'status_forced_by_rule' | 'vague_date' | 'needs_reextract' | 'reextract_exhausted' | 'edited_by_user' | 'injection_suspected'
export type Band = 'Low' | 'Medium' | 'High'
export interface Risk { s: 0 | 1 | 2; t: 0 | 1 | 2; c: 0 | 1 | 2; d: 0 | 1 | 2; total: number; band: Band; reasons: { s: string; t: string; c: string; d: string } }
export interface Source { label: string; kind: 'request' | 'reply'; text: string; createdAt: string }
export interface Item { ref: string; revision: number; statement: string; category: Category; status: Status; sourceLabel: string | null; quote: string | null; start: number | null; end: number | null; evidenceType: 'quote' | 'absence'; rationale: string; flags: Flag[]; related: string[]; risk: Risk | null; reviewState: ReviewState; createdBy: string }
export interface Proposal { id: number; kind: 'change_item' | 'add_item' | 'conflict' | 'repeat'; ref: string | null; before?: { statement: string; status: Status }; after?: { statement: string; status: Status; category: Category }; description?: string; sourceLabel: string; quote: string; start: number; end: number; rationale: string; baseVersion: number; state: 'pending' | 'approved' | 'edited' | 'rejected' }
export interface Question { ref: string; text: string; rank: number; total: number; band: Band }
export interface BriefVersion { version: number; markdown: string; createdAt: string; snapshot: Item[] }
export interface AgentStep { seq: number; agent: 'orchestrator' | 'extractor' | 'validator' | 'gap_finder' | 'risk' | 'clarification' | 'reply'; kind: 'model_call' | 'tool_call' | 'handoff' | 'retry'; tool?: string; status: 'ok' | 'error' | 'rejected'; errorCode?: string; durationMs: number; note?: string }
export interface AgentRun { id: string; trigger: 'initial' | 'reply' | 'retry'; state: 'running' | 'succeeded' | 'partial' | 'failed'; fallbackUsed: boolean; toolCalls: number; tokens: number; steps: AgentStep[] }
export interface RequestSnapshot { id: string; title: string; currentVersion: number; sources: Source[]; items: Item[]; proposals: Proposal[]; questions: Question[]; versions: BriefVersion[]; activeRun: AgentRun | null; injectionSuspected: boolean }
