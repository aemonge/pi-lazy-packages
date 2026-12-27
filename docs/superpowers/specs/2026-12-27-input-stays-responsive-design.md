Status: implemented 2026-12-27

# pi-lazy-packages — typing stays responsive while the load runs (design addendum)

Intent: the loader's promise is "your prompt first, your packages a second later" — typing must never
block; only the first turn waits. On 2026-12-27 the owner reported the composer blocked and "modified"
while the load ran.

## Root cause (2026-12-27; pi 1.7.0 repo-local, and the global 1.6.0 then 1.12.0, agree)

1. **Not a pi gate.** `interactive-mode.js` attaches stdin (raw), focuses the editor and calls `ui.start()`
   *before* pi awaits the `session_start` emit (1.6.0 `:773-777` vs `:860` → `agent-session.js:2786`; the
   comment "Accept text while startup completes" is at 1.7.0 `:797`). Keystrokes wait in the tty buffer until
   the event loop turns; only extension shortcuts are bound after the emit. A prompt submitted during the load is
   held by pi, not run half-loaded: `onInputCallback` is set only in `getUserInput()`, after `init()` (1.7.0
   `interactive-mode.js:3633`; same in 1.12.0), so the submit lands in `pendingUserInputs` (`:2897`) and reaches
   `session.prompt` once startup — and the load — are done, with every lazy tool, hook and command in that first
   turn. The `before_agent_start` gate covers the other entry points (`pi.sendUserMessage`, RPC).
2. **One continuous main-thread block.** jiti's async `import()` resolves on a microtask, so
   `await import(entry)` never yields a turn: the whole lazy chain (1.4–1.8 s warm; ~13 s with a cold jiti
   transform cache) is one block, and keystroke echo — which needs a loop turn — waits for it.
3. **Editor swap mid-load.** `@aemonge-dev/pi-stardeck` calls `ctx.ui.setEditorComponent` in its
   `session_start` (fastest-first: ~315–445 ms in) and again at `resources_discover`; pi's swap copies the
   text, not cursor/mode. The 2026-12-04 fastest-first addendum had ruled editors and footer/deck not lazy;
   the README had drifted.

## Decisions (aemonge, 2026-12-27)

- **F3 — the deck stays eager.** `npm:@aemonge-dev/pi-stardeck` moved to `packages` (owner, live config).
  README "What is safe to lazy" and its example config follow the addendum: the editors (autopair,
  vim-editor) and the footer/deck (stardeck) eager. Owner confirmed the felt problem gone.
- **F2 — the load yields between packages.** `await new Promise((r) => setImmediate(r))` as the first
  statement of the per-package loop in `load.ts`. One block becomes stalls no longer than the slowest
  package; stdin drains between them. The first-turn gate, replay, ordering, timings and toasts are
  unchanged. `/reload` or Ctrl+C mid-load was already handled (`isShutdown()` + `finally`). Verified on 1.7.0 and
  1.12.0: a mid-load submit is queued by pi, so the first turn keeps every lazy hook and command (a review
  suspected otherwise; the submit handler's direct `session.prompt` calls are its compaction and streaming
  branches, which an idle startup never takes).
- **F1 — not returning the load from `session_start`: rejected.** It fixes nothing (pi is not the gate) and
  leaves the lazy packages' shortcuts unbound until `/reload` (pi binds shortcuts once, after the emit).
- **Not pursued, measured:** `NODE_COMPILE_CACHE` (no gain: 1.74 s vs 1.75 s), `JITI_FS_CACHE=<dir>` (not a
  path — the cache is `os.tmpdir()/jiti`), parallel or worker-thread loading (factories need the
  main-thread `ExtensionAPI`).

## Known limits (2026-12-27 addendum)

- Within one package, entries still load back-to-back; the worst stall is the slowest package in the list
  (pi-lens ≈ 0.5 s on aemonge's machine). "Instant" is not reachable from the extension: 81 % of the load
  is five packages' own module code, and pi's base startup is ~0.57 s.
- A cold jiti transform cache (first launch after `/tmp` is wiped) costs ~13 s once; only a persistent
  `TMPDIR` for pi avoids it.
- `timings.json` keeps entries for packages that are no longer lazy (shared across projects by design);
  never sum all keys.
- Built-in TUI commands typed during the load now run at once instead of waiting for the chain: harmless for
  `/settings`, `/model`, `/thinking` and `!` bash lines; for `/reload` it means pi reloads while its startup
  `session_start` is still pending — not analysed, so let the toast come first.

## Verification

- `test/loading.test.ts`: a `tick` fixture whose `setImmediate` callback must be logged after its own
  `session_start` replay and before the next package's factory — red without the yield, green with it.
- `npm run typecheck && npm test`. Live: type during the `loading …` footer; keys echo between packages.

Result (2026-12-27): red without the yield (`tick:immediate` missing at assertion time), green with it —
63/63, typecheck clean. Reviewed: the one Important (a mid-load submit losing lazy hooks) was refuted by
`onInputCallback`; four doc one-liners applied.
