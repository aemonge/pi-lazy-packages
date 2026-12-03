Status: draft

# pi-lazy-packages — design

## Intent

Opt-in lazy loading of pi package extensions. A package marked lazy keeps its skills, prompts and
themes loaded eagerly, but its extension module loads **after the TUI is up** (from `session_start`),
and the **first agent turn waits** for that load. Default: nothing is lazy — zero behavior change
until a package is listed in `lazyPackages`.

## Why

Measured 2026-12-03 on pi 1.7.0 / Bun 1.4.4, `~/.pi/agent`, 19 npm packages:

- `PI_TIMING=1`: 1.4–1.8 s of a ~2 s startup is extension **module import** (CPU-bound; every factory
  is < 35 ms). pi-lens 627 ms, pi-transcript-ui 405 ms, pi-subagents 280 ms, pi-web-access 111 ms,
  pi-context-decisions 76 ms, pi-vim-editor 69 ms; the other 13 ≤ 47 ms each.
- pty probe: pi awaits every extension **factory** before the first TUI frame (a 3 s factory moves
  the first render from 1.05 s to 4.08 s). Work awaited inside a **`session_start`** handler does
  **not** block the composer (first render stays at 1.11 s; only the footer waits).
- Not the cause: network, MCP, themes, prompt templates, context files.

So the win is not loading faster; it is loading the heavy packages after the user can type.

## Goals / Non-goals / Anti-goals

Goals

- Listed packages load lazily; everything else is untouched.
- First turn never runs without the lazy packages' tools (gate).
- A misconfigured entry is reported, never silently double-loaded.

Non-goals (v1)

- `git:` and local package sources (all candidates are `npm:`).
- Hot reload, per-package timeouts, a `/command` that edits `settings.json`.
- Any change to pi core.

Anti-goals

- Behavior changes without an explicit `lazyPackages` entry.
- Loading a package both eagerly and lazily.
- A first turn that silently lacks `subagent` / `lens_diagnostics` / other lazy tools.

## Configuration

`~/.pi/agent/settings.json`:

```json
{
  "packages": [
    { "source": "npm:pi-lens", "extensions": [] },
    { "source": "npm:pi-transcript-ui", "extensions": [] },
    { "source": "npm:pi-subagents", "extensions": [] }
  ],
  "lazyPackages": ["npm:pi-lens", "npm:pi-transcript-ui", "npm:pi-subagents"]
}
```

- The object form with `"extensions": []` is pi's documented way to keep a package's skills while
  skipping its extension eagerly (`docs/packages.md` → "Select package resources").
- `lazyPackages` is the explicit intent; `"extensions": []` alone can legitimately mean "skills only".

Consistency guard, evaluated at `session_start`:

| Case | Action |
|---|---|
| Listed in `lazyPackages`, still eager (string form or object without `"extensions": []`) | notify + skip — avoids a double load |
| Listed, but not installed / not in `packages` | notify + skip |
| Package has no extension entry (no `pi.extensions`, no `extensions/`) | notify + skip |

Open (spike S5): if pi preserves unknown keys inside a package object, a one-edit form
`{ "source": "npm:pi-lens", "extensions": [], "lazy": true }` could replace the separate list.
Default is the explicit list until S5 is answered.

## How it works

1. **Factory**: registers handlers only. No I/O, no timers (pi may run factories in invocations
   that never start a session).
2. **`session_start`** (any `reason`; each runtime instance loads once — `/reload` rebuilds the
   runtime and re-runs this):
   - read `settings.json` via `getAgentDir()` (`ExtensionAPI` exposes no settings accessor);
   - resolve `npm:<name>` → `<agentDir>/npm/node_modules/<name>` (strip a `@version` suffix);
   - find extension entries: `package.json` → `pi.extensions` (globs relative to the package root);
     else the conventional `extensions/` directory; else nothing (guard above);
   - for each entry, in listed order: `await import(absolutePath)` (native dynamic `import()`; pi's
     jiti registers a global ESM hook so `.ts` entries resolve), then `mod.default(pi)` with the
     loader's own `pi` — there is no public per-extension loader API;
   - one status line while loading (`ctx.ui.setStatus`), cleared when done.
3. **`before_agent_start`**: `await ready`. A no-op after the first load. Pi awaits this hook before
   a run starts, so the first Enter waits instead of firing without the lazy tools.
4. **`session_shutdown`**: set a flag; no notifications after it. Nothing to close (modules cannot
   be unloaded; this matches pi's own `/reload` behavior for factories).

Loading is sequential by default (deterministic order, simple errors). Parallel `import()` is
CPU-bound on one thread anyway; revisit only if the spike shows a real wall-clock gain.

## Risks to prove in the spike (first task; throwaway, no product code)

| # | Question | If it fails |
|---|---|---|
| S1 | Late-loaded packages register `session_start` handlers (subagents widget, pi-lens LSP, transcript UI) that never fire. Do they still work? | Keep that package eager; document it |
| S2 | Lazy factories get the loader's `pi`. subagents/web-access deactivate "only their own tools" at `session_start` — does ownership still hold? Check `pi.getActiveTools()` after load and run the `subagent` tool once | Same fallback |
| S3 | Native `import()` of a `.ts` entry from inside a jiti-loaded extension works on this pi/Bun (beval-pi-lazy-loader relies on it; re-verify on 1.7.0) | Load via a `jiti` instance instead |
| S4 | Awaiting `before_agent_start` delays the run **and** tools registered during the gate are in that first request | Gate on `input` instead, or accept the gap |
| S5 | Unknown keys survive inside `packages` object entries | Keep the explicit list |

## Verification

From `~/projects/pi-lazy-packages`:

```bash
npm run typecheck && npm test
# eager list must not contain the lazy packages:
PI_TIMING=1 pi --mode rpc --no-session </dev/null 2>&1 | grep -A40 'Startup Timings: extensions'
# first render ≤ 1.5 s with the three heavy packages lazy (baseline today ≈ 3 s):
python3 scripts/pty-probe.py
```

Plus, in a live session: first turn after a gated load has `subagent` and `lens_diagnostics` active;
no guard warnings; `pi-lens` skills still listed.

## Approaches

- **A. Install `beval-pi-lazy-loader` + one shim file per package** — zero code, but no first-turn
  gate, a directory of shims to maintain, and a per-file UX. Rejected.
- **B. Own extension configured by entry paths** — ~60 lines, but the config carries fragile
  absolute paths. Rejected by aemonge.
- **C. Own extension configured by package names** (chosen) — opt-in, non-aggressive default, one
  list to maintain. Cost: it replicates pi's package-entry discovery (~3× the code of B).

## Decisions (aemonge, 2026-12-03)

- Approach C. Lazy packages are set manually; nothing is lazy by default.
- Name `pi-lazy-packages` (`pi-prompt-first` rejected: it names the symptom, not the mechanism).
- Home `~/projects/pi-lazy-packages`. Another agent resumes from `PROMPT.md`.

## Left to the builder

- Exact glob semantics for the conventional `extensions/` directory — match pi's resource loader;
  pin it with a fixture package in `test/`.
- Wording of the status line and guard notifications.
- Whether to load in parallel, after the spike measures it.
