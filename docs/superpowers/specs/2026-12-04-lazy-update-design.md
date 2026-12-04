Status: implemented 2026-12-04

# pi-lazy-packages — updates for lazy packages (design addendum)

Base: `2026-12-03-lazy-packages-design.md` and `2026-12-04-fastest-first-design.md`. Approved by
aemonge on 2026-12-04 in conversation, after weighing the alternatives below.

## Intent

Lazy packages are invisible to `pi update` (it walks `settings.packages` only —
`package-manager.js` `update()`), so give them the same **explicit** update path pi gives eager ones,
plus the two notices pi never gives anyone: "updates available" before, "updated since last launch"
after.

## Why

pi 1.6 never auto-updates an installed user package at startup: `resolvePackageSources` installs only
what is missing or breaks the configured range, and refreshes only `-e` temporary sources ("they have
no `pi update` path"). Updates are explicit for eager packages; lazy ones only lose that explicit
path. Two lists, two updaters, both explicit — nothing changes under the user without consent.

Alternatives rejected: auto-install in the background at startup (pi refuses it for user packages on
purpose: consent, a bad update surfacing at the next launch with no context, network every launch);
keeping lazy packages in `packages` and suppressing the import (impossible — every eager module is
imported before the loader runs); a shell alias (fragile, outside pi). The real end state — `pi update`
walking a lazy list natively — is an upstream request, not code here.

## Goals / Non-goals

Goals

- `/lazy-update` is `pi update` for the lazy list: the same npm call pi makes, from→to toast.
- "updated since last launch" toast at `session_start`, only when something changed.
- "updates available" toast after the load — never on the gate, never installs.

Non-goals

- Auto-install at startup; pi core changes; bun/pnpm argument variants (the agent npm root has a
  `package-lock.json` — npm); ranged or pinned lazy sources (`npm:name@range` is not a supported lazy
  source today); `git:` sources.

## Design

- `LazyPackage` (`plan.ts`) gains `name` (bare npm name) and, only when the manifest has a string
  `version`, `version`. `plan.ts` stays pure; `plan.test.ts` expectations gain the fields.
- Timings file (`<agentDir>/cache/pi-lazy-packages/timings.json`): values become
  `{ "ms": 627, "version": "1.2.3" }`; a bare number (the previous format) is read as `{ ms }` with no
  version.
- **Updated since last launch** (`load.ts`): for each planned package with a version and a previous,
  different version → one info toast `updated since last launch: beta 0.9.0 → 1.0.0, …`; silent when
  nothing differs or the previous version is unknown. Recorded with the timings.
- **`/lazy-update`** (new `update.ts`, registered in `index.ts`): `updateLazy(packages, agentDir,
  run = runNpm, npmCommand = ["npm"])`. Specs `name@latest` for each package — pi installs `@latest`
  for unversioned sources (`updateNpmBatch`), while `npm update` would stay inside the `^` ranges
  `pi install` wrote. Arguments mirror pi's `getNpmInstallArgs` for npm: `install <specs> --prefix
  <realpath(agentDir/npm)> --legacy-peer-deps --no-audit --no-fund` (`--legacy-peer-deps` is pi's own
  rule: stale auto-installed pi peers block updates otherwise). Command: the `npmCommand` array from
  `pi.getSettings()` when non-empty (pi's `getNpmCommand`), else `npm`. Empty list → `nothing to
  update` without running; non-zero exit → throw with the stderr tail; afterwards re-read the installed
  versions → `updated: a 1.0.0 → 1.1.0, … — /reload to apply` or `nothing to update`. The command
  handler notifies `info` / `error` (`lazy-update: …`).
- **Updates available** (new `check.ts`, kicked off from `index.ts` once the load resolved, never
  awaited by `session_start`): `checkUpdates(packages, fetchImpl = fetch, timeoutMs = 5000)` →
  `GET https://registry.npmjs.org/<name>/latest` for every package in parallel (`@scope/name` →
  `@scope%2Fname`, pi-fastboot's encoding), `AbortSignal.timeout`, failures skipped silently; packages
  without a known version are skipped; returns `name current → latest` per newer package; toast
  `updates available: … — /lazy-update` when non-empty and the session is not shut down.
- Tests: `test/update.test.ts` and `test/check.test.ts` with injected `run` / `fetchImpl`;
  `test/load.test.ts` stubs `globalThis.fetch` for the file and captures `registerCommand`.

## Verification

`npm run typecheck && npm test` (count per the plan). Host: `/lazy-update` → toast with from→to, then
`/reload`; the next launch toasts "updated since last launch" once; with a newer version published,
"updates available" appears after the load. README rewritten per the fastest-first addendum's README
section, with the all-lazy list as the example and an **Updating** section (two lists, two updaters;
never `pi install` a lazy package).
