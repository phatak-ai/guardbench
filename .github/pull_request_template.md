<!--
Keep this short. The detail belongs in the commit body, where it stays with the code.
-->

## What and why

<!-- One or two sentences. -->

## What you measured

<!-- Numbers, before and after. "Recall on in.aadhaar goes 0.94 -> 1.00, nothing else moves" is
     reviewable; "improves detection" is not. Say which tool and version you measured against. -->

## Checklist

- [ ] `npm run lint` and `npm test` pass
- [ ] A new label has a generator, **look-alikes that fail the check**, and a row in `docs/LABELS.md`
- [ ] A new adapter documents its label mapping, per `docs/ADAPTERS.md`
- [ ] A new framework case has its benign counterpart
- [ ] Nothing in `datasets/holdout/` was made easier
- [ ] No real personal data, anywhere, including your own
