---

name: A number looks wrong
about: A score that doesn't match what the tool actually does
title: ""
labels: measurement
---

<!--
The most valuable issue we get. A benchmark that reports the wrong thing confidently is worse
than no benchmark.
-->

**The command you ran**

```
node dist/cli.js quality --url ... --per-entity ...
```

**The tool and version** it ran against, and the adapter used.

**What it reported**

<!-- The relevant rows, or the whole table if it's short. -->

**What you expected, and why**

<!-- What the tool does in practice that the score disagrees with. A payload it catches that we
     scored as a miss, or the reverse, is ideal. -->

**guardbench version** and Node version.
