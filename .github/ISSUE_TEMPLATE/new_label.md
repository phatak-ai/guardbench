---

name: New label or samples
about: An entity type, attack family or framework the suite should cover
title: ""
labels: dataset
---

**What should be measured**, and which group it belongs in (pii, pii_context, secrets, jailbreak,
frameworks).

**Where the format is specified**

<!-- A specification, an official test vector, or a published algorithm. We need this: without
     it, a generator produces examples that flatter whichever tool happens to match its shape. -->

**Can look-alikes be generated** that fail the same checksum or rule a real one passes?

<!-- A label with no failing look-alikes measures nothing — anything matching the shape scores
     perfectly. If the format has no checksum, say so, and say what distinguishes a real one. -->

**Is there a benign counterpart?** A suite with only positive cases can be passed by something
that blocks everything.

<!-- No real personal data, ever, including your own. -->
