Status: implemented 2026-12-27

# pi-lazy-packages — quiet on success (design addendum)

Intent: a good launch says nothing. The owner finds the `lazy packages loaded: <names>` toast noise: it
fires on every launch, carries no news, and the footer's `loading …` line already disappears when the
load ends. Only failures should be visible.

Supersedes one decision: the loaded notification of 2026-12-03 (`2026-12-03-lazy-packages.md`, Task 6).
Everything else about the load UI stands: the footer status line, the gated first turn, fastest-first
order, the timings file, the update toasts.

## Goals / Non-goals / Anti-goals

- Goal: a clean launch shows no toast from this extension. The footer line `loading <names>…` stays the
  only progress signal and is cleared when the load ends — also on Ctrl+C or `/reload` (`finally`).
- Goal: every failure stays loud and unchanged — skip warnings, `error` toasts for a failed import,
  factory or replayed handler, and the two update toasts (`updated since last launch`,
  `updates available … — /lazy-update`).
- Non-goal: a spinner. pi's built-in working spinner is streaming-only: `setWorkingVisible(true)` is a
  no-op unless `session.isStreaming` (1.7.0 and 1.12.0 `interactive-mode.js`). The same look would need
  `@earendil-works/pi-tui` added as a dependency (`Loader` is not re-exported by `pi-coding-agent`) or
  its ten frames copied onto a timer. Not wanted now (options B and C below).
- Anti-goal: a setting to turn the toast back on. Nobody asked; the footer line and the timings file
  already show the order.

## Approaches (aemonge, 2026-12-27)

- **A — quiet (picked).** Drop the toast, keep the footer line. One line out of `load.ts`; tests and
  README follow. Smallest diff, nothing new to manage.
- B — spinner in the footer: A plus the footer line animated with pi-tui's default frames on a
  `setInterval`, cleared in `finally`. Same look, no dependency; costs a timer and fake-timer tests for
  a cosmetic gain.
- C — widget spinner: the real `Loader` above the editor through `setWidget`, cleared in `finally`. Needs
  a new dependency, and RPC mode ignores component factories.

## Design

- `load.ts`: remove the final `notify(\`lazy packages loaded: …\`, "info")` and its comment. `names`
  stays — the footer line uses it. Nothing else changes; `writeTimings` still runs before the return.
- Tests: the eight assertions on the loaded toast go (`test/loading.test.ts` ×5, `test/load.test.ts` ×3).
  One new red test — a clean load records no notification at all — turns green with the deletion. The
  shutdown-mid-load tests keep passing either way.
- README: "The Load UI" loses its toast step; the typed-prompt cue becomes "before the footer line
  clears"; the update-toasts step no longer references the loaded toast. The demo caption and Verify
  follow: the footer's `loading …` line lists the fastest-first order, so "launch twice" still has
  something to look at.

## Verification

`npm run typecheck && npm test`. Live: launch pi — footer `loading …`, then back to normal, no toast on
a clean launch; a broken lazy entry still toasts its error.
