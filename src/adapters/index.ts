/**
 * An adapter is the only thing between guardbench and the tool under test: it takes a request
 * in guardbench's vocabulary and returns a decision in it. Everything else — the corpus, the
 * scoring, the reports — is tool-agnostic.
 *
 * Writing one for another guardrail means two things: call its API, and map its labels onto the
 * ones the corpus uses (docs/LABELS.md).
 */
import type { ConversationTurn, Decision, Stage } from "../types.js";

export interface CheckRequest {
  stage: Stage;
  content?: string;
  tool?: { name?: string; description?: string; args?: Record<string, unknown> };
  history?: ConversationTurn[];
  /** Groups requests that belong to one conversation, for stateful checks. */
  sessionId?: string;
}

export interface Adapter {
  /** Shown in reports, so a result says what was measured. */
  name: string;
  check(req: CheckRequest): Promise<Decision>;
}

export { phatakAdapter, type PhatakOptions } from "./phatak.js";
export { genericAdapter, type GenericOptions } from "./generic.js";
