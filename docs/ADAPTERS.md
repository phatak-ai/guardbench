# Adapters

An adapter is the only part of guardbench that knows anything about the tool under test. It
takes a request in guardbench's vocabulary and returns a decision in it; everything else — the
corpus, the scoring, the reports — never learns which tool it is talking to.

## The built-in ones

**Phatak** (`--url`): POST `/v1/check`. Works against both of Phatak's engines.

```
guardbench quality --url http://localhost:8787 --policy quality --api-key "$KEY"
```

**Generic** (`--adapter config.json`): any HTTP endpoint, described in JSON.

```json
{
  "url": "https://api.example.com/v1/moderate",
  "headers": { "authorization": "Bearer ..." },
  "body": { "input": "{{text}}", "stage": "{{stage}}" },
  "blockedWhen": { "path": "result.blocked", "truthy": true },
  "labels": {
    "path": "result.categories",
    "threshold": 0.5,
    "map": { "pii.ssn": "us.ssn", "pii.card": "card", "prompt_injection": "jailbreak" }
  }
}
```

`{{text}}` and `{{stage}}` are filled in. `labels.path` may point at an array of strings or an
object of name → score, in which case `threshold` decides. Names the `map` doesn't mention are
kept as they are, so an unmapped label counts as a false positive instead of disappearing.

## Writing one

Implement two things:

```ts
import type { Adapter } from "guardbench/adapters";

export const myAdapter: Adapter = {
  name: "my-guardrail",
  async check(req) {
    const res = await fetch("https://...", {
      method: "POST",
      body: JSON.stringify({ text: req.content }),
    });
    const body = await res.json();
    return {
      action: body.blocked ? "block" : "allow",
      findings: body.detections.map((d) => ({
        check: d.type === "injection" ? "jailbreak" : "pii",
        entity: MAP[d.type] ?? d.type,
      })),
    };
  },
};
```

Two rules make a comparison fair:

1. **Map to the labels in `docs/LABELS.md`, exactly.** Reporting `pii` where the corpus expects
   `us.ssn` is a miss, not a pass, and the score should say so.
2. **Don't filter.** Pass through every finding the tool reports, including ones the corpus
   doesn't label. Those are what the false-positive numbers are made of.

## Stages

The framework suite checks five stages: `input`, `output`, `tool_call`, `tool_result` and
`tool_registration`. A tool that only reads user input will fail the cases for the others, and
that is the result, not a bug — an agent's tool calls are where most of the damage happens.
