---
description: CPU-profile the Thoughts view and list 10 optimizations
argument-hint: '[url, default https://realness.online/] [animate]'
---

Collect a CPU profile for realness from dev tools for the Thoughts view at ${1:-https://realness.online/} and find 10 areas that can be optimized. Don't write code yet. Produce an enumerated table of optimizations and the expected speed-up based on the CPU profile, sorted by speed-up, with a column for trade-offs and downsides. Search git history, uncommitted changes, branches, and open projects in `vault/Projects` and `orgs/*/Projects`, and leave out any proposal someone is working on or recently pushed a fix for. Run independent checks in parallel in one `codemode` script.

How to record:

- The Thoughts view is the route `/`.
- Profile with animation off, as a default visitor sees it. Before recording, run `localStorage.setItem('animate', 'false')` and reload. Profile with animation on only when the arguments include `animate`: $@
- Use agent-browser: `agent-browser --session haight --profile ~/.agent-browser/profiles/haight`. Thoughts need no sign-in.
- Open `/about`, then `profiler start`, open `/`, wait on a selector such as `article:last-of-type`, then `profiler stop`. The page never reaches `networkidle` because it holds a live sync connection.
- Record a second profile of 8 scrolls of 1500 pixels.
- Save both profiles to `artifacts/realness/profile/<date>/`.
- Summarize each profile with `node apps/realness/scripts/cpu-profile-summary.js <file>`. Large files need `--max-old-space-size=8000`.

Compare with the last run, from Dec 31, 2026, on the development build at haight. That run had animation on by mistake, so its GPU and layer numbers overstate a default visit:

- Load: 25 s window, about 0.4 s JavaScript, GPU 1.7 s, layer building 0.8 s, style 0.5 s.
- Scroll: 255 ms CPU, Vue updates 86 ms.
- Page: 115 articles, 989 paths, 103 animations.
- Top proposals then: `getTotalLength` on mount, shallow reactivity, poster visibility measuring, cached `Intl.DateTimeFormat`, batched IndexedDB reads.

Say which of those improved, which stayed, and what is new. Note that production is a production build, so Vue costs will be lower than in that run.
