# Security

## Reporting

A vulnerability in a guardrail that guardbench tests belongs to that tool's maintainers, not
here. For a problem in guardbench itself, email the address on the
[phatak-ai](https://github.com/phatak-ai) profile rather than opening a public issue, and give it
a few days before disclosing.

## What this project handles

guardbench generates synthetic identifiers and reads public datasets. It holds no real personal
data and never should: a pull request adding a real identifier, credential or message will be
declined, and the commit removed from history.

Two things worth knowing if you run it:

- **Sample text reaches the tool under test.** That is the point, but it means a run sends
  attack prompts and synthetic identifiers to whatever `--url` names. Don't point a run at a
  production endpoint whose logs you don't control.
- **Reports can contain sample text.** Some public datasets carry offensive or harmful content.
  Use `--no-text` before sharing a report from one.

## Secrets in the corpus

The generated keys and tokens are shaped like real ones so that detectors can be measured, and
they are not valid credentials for anything. They will still trip a secret scanner, which is
expected: a corpus of credentials that no scanner notices would not be measuring much. Nothing in
`datasets/` carries a working credential.
