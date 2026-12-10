import { z } from "zod";

export const analysisRepairSchema = z.enum(["structure", "evidence", "provider_json"]);
export type AnalysisRepair = z.infer<typeof analysisRepairSchema>;

export const providerReasonMessages = {
  output_limit: "The provider rejected the requested output token limit.",
  workspace_header: "Anthropic requires a workspace for this API key. Use a key scoped to a single workspace.",
  model_access: "The selected model or endpoint is unavailable to this API key. Check model access and project or workspace permissions.",
  billing: "The provider reported a billing issue. Check API credits and billing settings.",
} as const;

export const quotaExhaustedMessage = "The provider quota is exhausted. Check your API credits or spending limits.";

export const diagnosticSchema = z.object({
  stage: z.enum(["validate", "retell", "facts", "analyze"]),
  provider: z.enum(["groq", "gemini", "openai", "anthropic"]),
  code: z.enum(["rate_limited", "quota_exhausted", "provider_error", "provider_schema_rejected", "output_truncated", "invalid_retelling", "invalid_json", "schema_mismatch", "unknown_id", "duplicate_id", "missing_id", "invalid_evidence", "output_blocked"]),
  providerReason: z.enum(["output_limit", "workspace_header", "model_access", "billing"]).optional(),
  providerStatus: z.number().int().min(100).max(599).optional(),
  providerCode: z.enum([
    "json_validate_failed", "invalid_json_schema", "invalid_response_format", "invalid_request_error",
    "invalid_api_key", "authentication_error", "permission_error", "rate_limit_exceeded", "rate_limit_error",
    "insufficient_quota", "billing_error", "billing_hard_limit_reached", "spend_limit_exceeded", "spend_cap_exceeded", "enforced_spend_limit_reached", "ramp_limit_exceeded", "model_not_found", "not_found_error", "overloaded_error", "api_error",
    "INVALID_ARGUMENT", "PERMISSION_DENIED", "RESOURCE_EXHAUSTED", "UNAUTHENTICATED",
    "NOT_FOUND", "INTERNAL", "UNAVAILABLE",
  ]).optional(),
  requestId: z.string().regex(/^(?:req(?:uest)?[_-][a-z0-9_-]{1,110}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i).optional(),
  attempt: z.number().int().min(1).max(2).optional(),
  retryAfterSeconds: z.number().int().nonnegative().optional(),
  retryAllowed: z.literal(false).optional(),
  repair: analysisRepairSchema.optional(),
  nodeId: z.string().max(60).optional(),
  finishReason: z.enum(["stop", "length", "content-filter", "tool-calls", "error", "interrupted", "other"]).optional(),
  maxOutputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  reasoningTokens: z.number().int().nonnegative().optional(),
});

export function analysisRepairFor(diagnostic: GenerationDiagnostic | undefined): AnalysisRepair | undefined {
  if (!diagnostic || diagnostic.attempt !== 1 || !["facts", "analyze"].includes(diagnostic.stage)) return;
  if (diagnostic.code === "invalid_evidence") return "evidence";
  if (isGroqJsonValidationFailure(diagnostic)) return "provider_json";
  if (["invalid_json", "schema_mismatch", "unknown_id", "duplicate_id", "missing_id", "output_truncated"].includes(diagnostic.code)) return "structure";
}

export type GenerationDiagnostic = z.infer<typeof diagnosticSchema>;

export function isGroqJsonValidationFailure(diagnostic: GenerationDiagnostic) {
  return diagnostic.provider === "groq" && diagnostic.code === "provider_schema_rejected"
    && diagnostic.providerStatus === 400 && diagnostic.providerCode === "json_validate_failed";
}

export class GenerationRequestError extends Error {
  constructor(message: string, readonly diagnostic?: GenerationDiagnostic) {
    super(message);
  }
}
