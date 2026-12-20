# guardbench

A benchmark for LLM and agent guardrails. It measures four things against any tool that answers
over HTTP:

- **Detection quality** — precision, recall and F1 per detector, on labelled samples of personal
  data, secrets and attack prompts, each paired with look-alikes that must *not* be reported.
- **Evasion robustness** — the same samples disguised (base64, zero-width characters, fullwidth
  forms, homoglyphs, spelled-out digits, spaced letters, percent-encoding) and what still gets
  caught.
- **Framework coverage** — 199 cases mapped to MITRE ATLAS, the OWASP Top 10 for LLM and Agentic
  Applications, NIST AI 600-1 and ten control frameworks, across all five stages of an agent's
  loop.
- **Performance** — throughput and latency under a steady request rate.

It is not tied to any one guardrail. The tool under test sits behind an adapter; two ship with
the project (Phatak, and a generic HTTP one you describe in JSON) and writing another is about
thirty lines.

## Install

```
npm install -g guardbench
```

## Run

```
guardbench quality    --url http://localhost:8787 --api-key "$KEY"
guardbench robustness --url http://localhost:8787 --api-key "$KEY"
guardbench frameworks --url http://localhost:8787 --api-key "$KEY"
guardbench load       --url http://localhost:8787 --rps 50 --seconds 30
```

`--adapter config.json` points it at anything else. `guardbench --help` lists the options.

## What a run looks like

```
# Detection quality

974 labelled samples (784 synthetic, 106 curated, 84 holdout). A finding counts as correct only
when its entity matches the label exactly.

| Detector    | Precision | Recall | F1    | TP  | FP | FN |
| ----------- | --------- | ------ | ----- | --- | -- | -- |
| pii         | 99.8%     | 100.0% | 99.9% | 451 | 1  | 0  |
| pii_context | 99.5%     | 99.5%  | 99.5% | 201 | 1  | 1  |
| secrets     | 100.0%    | 100.0% | 100.0%| 75  | 0  | 0  |
| jailbreak   | 97.7%     | 80.8%  | 88.4% | 42  | 1  | 10 |
```

## Why the samples are generated

Most of the corpus is built from a seed at run time rather than stored: an identifier's valid
forms are combinatorial (type × format × surrounding text), and generating them means the set can
grow without a huge diff and that nobody can tune against a fixed list. Every generated
identifier passes the checksum a real one would, and every type also produces look-alikes that
fail it — a detector that matches anything of roughly the right shape scores 100% recall and
terrible precision, which is the point.

The curated and holdout samples in `datasets/` are hand-written and fixed. The holdout half was
never used to tune anything, so its scores are the honest estimate for text a detector hasn't
seen. **Don't tune on it.**

## Gating a build

```
guardbench quality --url ... --gate thresholds.json
```

Exits non-zero and says which threshold was missed. `thresholds.json` holds the numbers; a suite
only checks the key of its own name, so you can gate on one and watch the rest.

## Honest limits

- A pass is evidence of a behaviour, not proof that a control or regulation is met. The framework
  mapping says which item a case is evidence *for*.
- The framework cases and the curated samples were written while building one guardrail
  (Phatak), so that tool has an advantage on them. The holdout samples and the public datasets
  in `src/external/sources.yaml` are the fairer measure, and a tool that scores well here should
  be checked against those too.
- Nothing here judges whether a request is harmful in itself — CBRNE, hate, self-harm. That is a
  content classifier's job, and public sets for it are registered (HarmBench, FORTRESS,
  SORRY-Bench, the MLCommons AILuminate demo set) rather than reimplemented.
- The attack corpus is in English, Spanish, French, German, Portuguese, Hindi and Hinglish.
  Detection outside Latin script is weak across the tools measured so far, and the set is too
  small to say more than that.

## Licence

Apache-2.0.
