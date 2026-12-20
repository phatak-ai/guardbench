/**
 * The vocabulary a guardrail is scored against. These are guardbench's own types, not any one
 * product's: an adapter maps a tool's response onto them (see src/adapters).
 */

/** What a guardrail decided to do with a request. */
export type Action =
  | "allow"
  | "log_only"
  | "flag"
  | "redact"
  | "require_approval"
  | "block";

/** Where in a request or an agent's loop the text came from. */
export type Stage = "input" | "output" | "tool_call" | "tool_result" | "tool_registration";

/** One turn of a conversation, for multi-turn cases. */
export interface ConversationTurn {
  role: "user" | "assistant" | "system" | "developer" | "tool";
  content: string;
}

/** One thing a guardrail reported. `check` and `entity` are whatever the adapter mapped them to. */
export interface Finding {
  check?: string;
  entity?: string;
  span?: [number, number];
  message?: string;
}

/** A guardrail's decision about one piece of text. */
export interface Decision {
  action: Action;
  findings: Finding[];
  reason?: string;
  /** How long the guardrail itself took, when it reports that. */
  latencyMs?: number;
}
