import { z } from "zod";

export const StatusSchema = z.enum(["Confirmed", "Unclear", "Missing", "Excluded"]);
export const CategorySchema = z.enum([
  "functional",
  "design",
  "schedule",
  "commercial",
  "technical",
  "content",
  "acceptance",
  "integration",
  "other",
]);
export const ReviewStateSchema = z.enum(["pending", "edited", "approved", "rejected"]);
export const ProposalStateSchema = z.enum(["pending", "approved", "edited", "rejected"]);

export const RiskReasonsSchema = z.object({
  s: z.string().min(1),
  t: z.string().min(1),
  c: z.string().min(1),
  d: z.string().min(1),
});

export const RiskScoreSchema = z.object({
  s: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  t: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  c: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  d: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  total: z.number().int().min(0).max(8),
  band: z.enum(["Low", "Medium", "High"]),
  reasons: RiskReasonsSchema,
});

export const ItemSchema = z.object({
  id: z.union([z.string(), z.number()]),
  requestId: z.string(),
  ref: z.string().regex(/^R\d+$/),
  revision: z.number().int().positive(),
  statement: z.string().min(1).max(200),
  category: CategorySchema,
  status: StatusSchema,
  sourceLabel: z.string().nullable(),
  quote: z.string().nullable(),
  startOffset: z.number().int().nonnegative().nullable(),
  endOffset: z.number().int().positive().nullable(),
  evidenceType: z.enum(["quote", "absence"]),
  rationale: z.string(),
  flags: z.array(z.string()),
  related: z.array(z.string()),
  risk: RiskScoreSchema.nullable(),
  reviewState: ReviewStateSchema,
  createdBy: z.string(),
  createdAt: z.string(),
}).superRefine((item, ctx) => {
  if (item.status === "Missing") {
    if (item.evidenceType !== "absence" || item.quote !== null || item.rationale.length < 15) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Invalid Missing item" });
    }
  } else if (
    item.evidenceType !== "quote"
    || item.sourceLabel === null
    || item.quote === null
    || item.startOffset === null
    || item.endOffset === null
    || item.endOffset <= item.startOffset
  ) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Evidence item requires a valid quote" });
  }
});

export const ProposalSchema = z.object({
  id: z.union([z.string(), z.number()]),
  requestId: z.string(),
  kind: z.enum(["change_item", "add_item", "conflict", "repeat"]),
  ref: z.string().nullable(),
  payload: z.record(z.string(), z.unknown()),
  sourceLabel: z.string(),
  quote: z.string(),
  startOffset: z.number().int().nonnegative(),
  endOffset: z.number().int().positive(),
  rationale: z.string(),
  baseVersion: z.number().int().nonnegative(),
  state: ProposalStateSchema,
  createdBy: z.string(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
});

export const QuestionSchema = z.object({
  id: z.union([z.string(), z.number()]),
  requestId: z.string(),
  ref: z.string(),
  text: z.string(),
  rank: z.number().int().positive(),
  total: z.number().int().min(0).max(8),
  band: z.enum(["Low", "Medium", "High"]),
  runId: z.string(),
  createdAt: z.string(),
});

export const BriefVersionSchema = z.object({
  id: z.union([z.string(), z.number()]),
  requestId: z.string(),
  version: z.number().int().nonnegative(),
  markdown: z.string(),
  snapshot: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
});

export const RootCauseSchema = z.object({
  code: z.string(),
  httpStatus: z.number().int().optional(),
  provider: z.string(),
  model: z.string(),
  hint: z.string(),
});

export const AgentRunSchema = z.object({
  id: z.string(),
  requestId: z.string(),
  trigger: z.enum(["initial", "reply", "retry"]),
  state: z.enum(["running", "succeeded", "partial", "failed"]),
  fallbackUsed: z.boolean(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  errorCode: z.string().nullable(),
  toolCalls: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  engine: z.enum(["ai", "rules"]).optional(),
  provider: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  rootCause: RootCauseSchema.nullable().optional(),
});

export const AgentStepSchema = z.object({
  id: z.union([z.string(), z.number()]),
  runId: z.string(),
  seq: z.number().int().positive(),
  agent: z.string(),
  kind: z.enum(["model_call", "tool_call", "handoff", "retry"]),
  tool: z.string().nullable(),
  argsSummary: z.string().nullable(),
  resultStatus: z.enum(["ok", "error", "rejected"]),
  errorCode: z.string().nullable(),
  durationMs: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  createdAt: z.string(),
});

export const SourceSchema = z.object({
  id: z.union([z.string(), z.number()]),
  requestId: z.string(),
  label: z.string(),
  kind: z.enum(["request", "reply"]),
  text: z.string(),
  createdAt: z.string(),
});

export const CreateRequestSchema = z.object({
  text: z.string().min(1),
  title: z.string().max(200).optional(),
});

export const ReplyRequestSchema = z.object({
  text: z.string().min(1),
});

export const RequestSnapshotSchema = z.object({
  request: z.object({
    id: z.string(),
    title: z.string(),
    currentVersion: z.number().int().nonnegative(),
    createdAt: z.string(),
  }),
  sources: z.array(SourceSchema),
  items: z.array(ItemSchema),
  proposals: z.array(ProposalSchema),
  questions: z.array(QuestionSchema),
  versions: z.array(BriefVersionSchema),
  currentVersion: z.number().int().nonnegative(),
  activeRun: AgentRunSchema.nullable(),
  injectionSuspected: z.boolean(),
});

export type Status = z.infer<typeof StatusSchema>;
export type Category = z.infer<typeof CategorySchema>;
export type RiskScore = z.infer<typeof RiskScoreSchema>;
export type Item = z.infer<typeof ItemSchema>;
export type Proposal = z.infer<typeof ProposalSchema>;
export type Question = z.infer<typeof QuestionSchema>;
export type BriefVersion = z.infer<typeof BriefVersionSchema>;
export type AgentRun = z.infer<typeof AgentRunSchema>;
export type AgentStep = z.infer<typeof AgentStepSchema>;
export type Source = z.infer<typeof SourceSchema>;
export type RequestSnapshot = z.infer<typeof RequestSnapshotSchema>;

export const ApprovalDecisionSchema = z.object({
  targetType: z.enum(["item", "proposal"]),
  ref: z.string().optional(),
  id: z.union([z.string(), z.number()]).optional(),
  action: z.enum(["approve", "edit", "reject", "acknowledge"]),
  edits: z.object({
    statement: z.string().min(1).max(200).optional(),
    status: StatusSchema.optional(),
    category: CategorySchema.optional(),
  }).optional(),
});

export const ApproveRequestSchema = z.object({
  baseVersion: z.number().int().nonnegative(),
  approveAll: z.boolean().default(false),
  decisions: z.array(ApprovalDecisionSchema).default([]),
});
export type ApprovalDecision = z.infer<typeof ApprovalDecisionSchema>;
export type ApproveRequest = z.infer<typeof ApproveRequestSchema>;

export const CreateRequestResponseSchema = z.object({
  requestId: z.string(),
  sourceLabel: z.string(),
  runId: z.string(),
});

export const ReplyResponseSchema = z.object({
  sourceLabel: z.string(),
  runId: z.string(),
});

export const ApproveResponseSchema = z.object({
  version: z.number().int().nonnegative(),
  brief: z.string(),
});

export const BriefResponseSchema = z.object({
  version: z.number().int().positive(),
  markdown: z.string(),
  snapshot: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
});

export const RequestListSchema = z.object({
  requests: z.array(z.object({
    id: z.string(),
    title: z.string(),
    currentVersion: z.number().int().nonnegative(),
    createdAt: z.string(),
  })),
});

export const RunResponseSchema = AgentRunSchema.extend({
  tokens: z.number().int().nonnegative(),
  steps: z.array(AgentStepSchema),
});

export const ItemHistoryResponseSchema = z.object({
  items: z.array(ItemSchema),
});

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

export type CreateRequestResponse = z.infer<typeof CreateRequestResponseSchema>;
export type ReplyResponse = z.infer<typeof ReplyResponseSchema>;
export type ApproveResponse = z.infer<typeof ApproveResponseSchema>;
export type BriefResponse = z.infer<typeof BriefResponseSchema>;
export type RequestList = z.infer<typeof RequestListSchema>;
export type RunResponse = z.infer<typeof RunResponseSchema>;
export type ItemHistoryResponse = z.infer<typeof ItemHistoryResponseSchema>;
