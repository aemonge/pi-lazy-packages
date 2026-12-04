Status: implemented 2026-12-04

# pi-lazy-packages — fastest-first loading (design addendum)

Base: `2026-12-03-lazy-packages-design.md` (implemented). This adds one loader behavior and the README
rewrite aemonge asked for on 2026-12-04. Everything not named here is unchanged.

## Intent

Load lazy packages fastest-first, ordered by the load time measured on the previous launch, so the cheap
packages' widgets, status lines and skills are up almost instantly while the heavy ones (`pi-lens`,
`pi-subagents`) finish last. Plus a README that leads with the Load UI and shows before/after.

## Why

aemonge: "load one by one, sorted by the fastest ones, with a time state to restore them next call".
The first-turn gate still waits for every package, so this buys perceived progress, not a shorter wait to
the first turn — said plainly; aemonge chose it anyway.

## Goals / Non-goals

Goals

- Every load measures each package; the measurement survives to the next `session_start` (also `/reload`).
- Fastest first; cold start and unmeasured packages keep the listed order.
- Without `lazyPackages` the extension still does no I/O and makes no UI call.

Non-goals

- Parallel imports (the cost is CPU-bound transpile; no gain), per-entry timing, a status counter,
  averaging/EMA (the classes are ~100× apart, 4 ms vs 600 ms; the last value orders them fine), any change
  to the gate, `git:` sources.

## Design

- **Measure**: `performance.now()` around one package's whole load (all its entries plus the replayed
  `session_start` handlers), rounded to ms. Failing packages are measured too.
- **Persist**: `<agentDir>/cache/pi-lazy-packages/timings.json`, `{ "npm:pi-lens": 627, … }`, one key per loaded
  package, written once after the loop with `writeFileSync`, best effort — any failure is ignored (a
  read-only home is a valid setup). Keys of packages outside the current list are kept (inert — only
  current sources are looked up) so per-project `lazyPackages` lists keep their order. Not written when
  the load is cut by shutdown (the loop's `return` already leaves before the write). The directory is created on write
  (`mkdirSync(dirname(path), { recursive: true })` inside the write's own `try`: a read-only home stays silent, a fresh
  install persists). aemonge's call (2026-12-04): under `cache/`, consistent with pi's own `cache/` dir and out of the
  agent-dir root — it reverses my earlier root-plus-no-`mkdir` call (`pi-vcc-config.json`, `fancy-footer.json`, …).
- **Read**: at the top of `loadLazy`, after the empty-plan return: `readFileSync` + `JSON.parse` in a
  `try`; keep only finite numbers; anything else is `{}`.
- **Sort**: `[...plan.load].sort((a, b) => rank(a) - rank(b))` with `rank(p) = timings[p.source] ??
  Number.MAX_SAFE_INTEGER`; the stable sort keeps listed order among equals and among unmeasured, and
  unmeasured go last.
- Status line text and the end toast list the loaded (sorted) order. No other UI change.
- `plan.ts` stays pure; all I/O lives in `load.ts`, which reads `getAgentDir()` at call time (the tests
  point it at a temp copy through `PI_CODING_AGENT_DIR`, as today).

## README (same plan, last task)

Order: 1) tagline + before/after table + the single `docs/demo.gif`; 2) **The Load UI** as a story —
footer `loading …`, cheap packages pop in, toast, a prompt typed early waits and runs with every tool;
3) what is safe to lazy (behaviour and tools yes; editors, footer/deck and the loader no; themes are
free) and Config; 4) How it works, including fastest-first; 5) Known limits; 6) Development / Verify.

Before/after rows: first render (`createAgentSessionRuntime` proxy, aemonge's machine: 1815–2400 ms
all-eager → 1174 ms with fifteen lazy → **566 ms** with everything lazy, pasted 2026-12-04; eager packages 19 →
5 → 1), typed while loading (waits blind vs runs with every tool), widgets and status while loading (nothing
vs the cheap ones live). Example config: aemonge's live all-lazy list (only the loader and the `git:` themes
package in `packages`), one caveat — the editor swaps in after the first frame.

Voice: the current tagline's voice, louder; no claim the measurements do not support. Numbers come from
aemonge's post-spike `PI_TIMING` output; if the transcript-ui spike was reverted, 1.17 s stands and the
table says so. No second recording.

## Approaches

- **A. Timings file, fastest first** (chosen): ~25 lines, four tests; cold start listed, then measured.
- **B. No code, hand-sorted list**: drifts with every package update and machine; not what was asked.
- **C. Proxy by package size on disk**: a guess at transpile cost; dropped.

## Verification

`npm run typecheck && npm test` — 43 tests (37 + 6: five planned, plus "keeps the timings of packages
outside the current list"). Live, aemonge: `PI_TIMING=1 pi --mode rpc
--no-session </dev/null 2>&1 | grep createAgentSessionRuntime`; launch pi twice — the second launch's
toast order differs from the listed order (fast ones first); `~/.pi/agent/cache/pi-lazy-packages/timings.json`
exists with one number per package.
