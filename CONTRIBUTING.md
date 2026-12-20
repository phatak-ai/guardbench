# Contributing to guardbench

Thanks for considering it. This is a benchmark, so the bar for changes is a little different
from most projects: a change that makes a tool look better without measuring anything new is a
change we have to turn down.

## What needs agreement first

Published scores are the product here, so some changes move numbers other people have already
cited. These need an issue and an agreed approach **before** you write the code:

- Changing an existing sample, label or framework case, rather than adding one.
- Thresholds in `thresholds.json`, or what the gate passes.
- How a score is computed, aggregated or reported.
- Anything touching `datasets/holdout/`.

A pull request that changes one of these without a linked issue will usually be closed — not
because the code is bad, but because a score change nobody agreed to is indistinguishable from
one made to flatter a tool. Adding new samples, labels, adapters or cases needs no prior issue.

If you're not sure which bucket a change falls in, open an issue and ask.

## Sign your commits (DCO)

Every commit needs a `Signed-off-by` line. It certifies that you wrote the change, or have the
right to submit it, under the [Developer Certificate of Origin](https://developercertificate.org).
There is no CLA and you keep your copyright.

```
git commit -s -m "quality: add a Verhoeff look-alike for Aadhaar"
```

`-s` adds the line for you, from your git `user.name` and `user.email`. To sign off work you have
already committed:

```
git rebase --signoff origin/main
```

CI checks this on every commit in a pull request and tells you which one is missing it.

## Use a no-reply email

Commits must not carry a personal mailbox — it ends up in a public log that gets scraped. Use
your GitHub no-reply address, which you can find under Settings → Emails:

```
git config user.email "12345678+yourname@users.noreply.github.com"
```

CI rejects commits from a free-mail provider (gmail.com, outlook.com and so on). Nothing stops
you from using a work or personal domain.

## What makes a good change

**New labels or samples.** A new entity type needs three things, or it will flatter whichever
tool happens to match its shape: a generator that produces examples passing the same checksum a
real one would, **look-alikes that fail it**, and a row in `docs/LABELS.md`. Say in the pull
request where the format came from — a specification, an official test vector, a published
algorithm. We don't take real personal data, ever, even your own.

**New adapters.** See `docs/ADAPTERS.md`. The mapping from a tool's labels to ours has to be
documented in the adapter, because that mapping is where a benchmark becomes unfair without
anyone noticing.

**New framework cases.** Tag them with the framework items the case is evidence for, and keep
the benign counterpart. A suite with no benign cases measures nothing: anything that blocks
everything scores perfectly.

**Don't tune on the holdout.** `datasets/holdout/` exists so that one set of numbers is honest.
A change that improves a score by making a holdout sample easier will be declined even if the
code is good.

## Running it

```
npm install
npm run build
npm test
npm run lint
```

To check your change end to end, point it at any guardrail you have running:

```
node dist/cli.js quality --url http://localhost:8787 --per-entity 3
```

## Pull requests

Use an [issue template](.github/ISSUE_TEMPLATE) to report something; blank issues are disabled,
because a measurement report without the command and the tool version can't be reproduced, and
reproducing it is the whole job.

- One subject per pull request. A new entity type and a refactor of the runner are two.
- Say what you measured, with numbers. "Recall on `in.aadhaar` goes from 0.94 to 1.00, no change
  elsewhere" is reviewable; "improve detection" is not.
- Keep the diff to what you describe. Formatting-only churn in files you didn't otherwise touch
  makes a change hard to read.
- `npm run lint` and `npm test` pass.

### Commit subjects

`type(scope): summary`, imperative, under 72 characters. The scope is optional.

```
quality: add a Verhoeff look-alike for Aadhaar
fix(adapters): retry a 429 instead of scoring it as a miss
docs: say where the in.pin_code format comes from
```

Accepted types: `feat`, `fix`, `docs`, `test`, `perf`, `refactor`, `chore`, `ci`, `build`,
`deps`, `quality`, `robustness`, `frameworks`, `load`, `adapters`.

The reasoning goes in the **commit body**, not the pull request description — the body stays with
the code when someone runs `git blame` in two years. A description that runs to several screens
is a sign the change should be two changes; write a few sentences in your own words and put the
detail in the commits.

### Style

Conventions a reviewer would otherwise have to repeat are in [AGENTS.md](AGENTS.md) — including
the rules that make this benchmark hard to game, which are the ones worth reading before a first
pull request.

## Reporting a problem with a measurement

If a number looks wrong, open an issue with the command you ran, the tool and version you ran it
against, and what you expected. A benchmark that reports the wrong thing confidently is worse
than no benchmark, so these are the most valuable issues we get.

## Security

Don't open a public issue for a vulnerability in a tool guardbench tests — report it to that
tool's maintainers. For a problem in guardbench itself, see `SECURITY.md`.
