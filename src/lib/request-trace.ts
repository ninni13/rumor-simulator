import { z } from "zod";
import { diagnosticSchema, type AnalysisRepair, type GenerationDiagnostic } from "./generation-diagnostics";

const count = z.number().int().nonnegative().safe().optional();
export const usageSchema = z.object({
  inputTokens: count,
  outputTokens: count,
  reasoningTokens: count,
  cachedTokens: count,
});
export const quotaBucketSchema = z.object({
  kind: z.enum(["requests", "daily-requests", "tokens", "project-tokens", "input-tokens", "output-tokens"]),
  remaining: z.number().int().nonnegative().safe(),
  resetInMs: count,
});
const responseTraceSchema = z.object({
  requestId: diagnosticSchema.shape.requestId,
  usage: usageSchema.optional(),
  retryAfterInMs: count,
  retryAdviceInMs: count,
  limits: z.array(quotaBucketSchema).max(6),
});
export type ResponseTrace = z.infer<typeof responseTraceSchema>;
export type QuotaBucket = z.infer<typeof quotaBucketSchema>;

export function readResponseTrace(response: Response): ResponseTrace | undefined {
  const header = response.headers.get("X-Rumor-Trace");
  if (!header) return;
  try {
    const trace = responseTraceSchema.safeParse(JSON.parse(header));
    if (trace.success) return trace.data;
  } catch { /* Ignore unreadable metadata. */ }
}

export type TokenEstimate = { inputTokens: number; outputAllowance: number };
export type RequestTrace = Pick<GenerationDiagnostic, "provider" | "stage"> & {
  event: "response" | "network_error" | "cancelled" | "paused" | "waiting" | "reused";
  at: number;
  experimentId?: string;
  nodeId?: string;
  model?: string;
  repair?: AnalysisRepair;
  retry?: number;
  status?: number;
  providerStatus?: GenerationDiagnostic["providerStatus"];
  code?: GenerationDiagnostic["code"];
  providerRequestId?: GenerationDiagnostic["requestId"];
  providerReason?: GenerationDiagnostic["providerReason"];
  providerCode?: GenerationDiagnostic["providerCode"];
  reason?: "estimated_tokens" | "retry_after" | "quota" | "wait_limit" | "retry_limit" | "provider_no_retry" | "run_paused";
  waitMs?: number;
  retryAfterSeconds?: number;
  estimate?: TokenEstimate;
  providerReported?: ResponseTrace;
};
