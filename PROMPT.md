# Handoff prompt — pi-lazy-packages

Paste the block below into the agent that resumes this work.

---

You are resuming `pi-lazy-packages`, a pi extension package at `~/projects/pi-lazy-packages`.
Read, in this order, before doing anything:

1. `docs/superpowers/specs/2026-12-03-lazy-packages-design.md` — the design. Approach C, opt-in:
   nothing is lazy until a package is listed in `lazyPackages`.
2. `README.md` — dev commands.
3. `~/.pi/agent/AGENTS.md` — the workflow that governs you (Deep Lane, `worker` subagents for all
   code, `ponytail` minimal diffs, TDD, spec/plan files under `docs/superpowers/`).

## State

Scaffold only. `index.ts` registers one empty `session_start` handler; `test/load.test.ts` checks
the entry exports a function. No lazy-loading logic exists. Nothing has been published.

## Why this exists

On this machine pi 1.7.0 spends 1.4–1.8 s of a ~3 s startup importing extension modules, and it
awaits every extension factory before the first TUI frame. Work started from `session_start` does
not block the composer (verified). So: render the prompt first, load marked packages after, and
gate the first agent turn on that load.

## Do next

1. **Spike first** — throwaway, no product code, nothing committed from it. Answer S1–S5 in the
   spec with evidence: `PI_TIMING=1 pi --mode rpc --no-session </dev/null` for eager timings,
   `python3 scripts/pty-probe.py` for first-render timing, a real session for S1/S2/S4. Report
   findings and any fallback a risk forces.
2. **Then plan**: write `docs/superpowers/plans/<date>-lazy-packages.md` per `writing-plans`, sized
   for `worker` execution, and get aemonge's approval before building.
3. **Then build** with `worker` subagents (TDD), `reviewer` on the diff, and the spec's
   Verification section as the definition of done.

## Rules

- Never add a dependency without asking aemonge first.
- Never edit `~/.pi/agent/settings.json` without showing the exact diff and waiting for a yes.
- Do not touch pi core. Do not publish to npm.
- Default behavior must be byte-for-byte unchanged when `lazyPackages` is absent or empty.
- Keep the scope in the spec's Non-goals; propose anything bigger as a one-line suggestion, do not
  build it.

## Done means

The spec's Verification section passes on this machine and the output is pasted into the final
report, including the first-turn tool check (`subagent`, `lens_diagnostics`) and the absence of
guard warnings.
