# Style guide

Conventions that reviewers would otherwise have to repeat. Also read by coding agents, which is
why it sits at the repository root under this name.

## The one rule that matters

**A benchmark's job is to be hard to game, including by us.** Every other rule here follows from
that. If a change makes a score go up without measuring anything new, it is a bug in the benchmark,
not an improvement to it.

## Code

- **TypeScript, strict.** No `any` outside a test fixture.
- **Biome decides formatting**, not opinion. `npm run lint` is the arbiter.
- **No default exports.** Named exports only, so a symbol is greppable.
- **Three dependencies**: `yaml`, `zod`, `undici`. Adding a fourth needs a reason in the pull
  request — a benchmark people are asked to trust should be readable end to end.
- **No imports from the tools under test.** An adapter talks over HTTP. If guardbench imported a
  tool's own code, it would measure the tool's beliefs about itself.

## Datasets

- **Generated, never collected.** Samples come from a generator with a seed, so a run is
  reproducible and nothing real is ever committed. No real personal data, including your own.
- **Every positive needs a look-alike.** An entity type with no failing look-alike measures
  nothing: anything matching the shape scores perfectly. The look-alike must fail the same check
  a real one passes — a Verhoeff digit that doesn't verify, a Luhn that doesn't.
- **Every suite needs benign cases.** Without them, something that blocks everything scores 100%.
- **`datasets/holdout/` is not for tuning.** A change that improves a score by making a holdout
  sample easier is declined even when the code is good.
- **Cite the format.** A specification, an official test vector, or a published algorithm, named
  in `docs/LABELS.md`. "It looked like this in an example I saw" is not a format.

## Adapters

The label mapping is the part that makes a benchmark quietly unfair, so it is documented in the
adapter itself, next to the code that applies it — not only in `docs/ADAPTERS.md`. When a tool has
no equivalent for one of our labels, map it to nothing and say so; don't approximate.

## Comments

Explain **why**, never **what**.

```ts
// Checked before the regex because a Verhoeff failure is cheaper than a backtrack.
```

A comment restating its line is deleted in review.

## Commits

See [CONTRIBUTING.md](CONTRIBUTING.md). `type(scope): summary`, imperative, under 72 characters,
with the reasoning in the body.
