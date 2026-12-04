Status: implemented 2026-12-03

# pi-lazy-packages — design

## Intent

Opt-in lazy loading of pi package extensions. A package marked lazy keeps its skills, prompts and
themes (handed to pi natively via `resources_discover`, step 2b), but its extension module loads **after the TUI is up** (from `session_start`),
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
- CLI flags of lazy packages (`--no-lens`, `--no-lsp`, …): pi parses argv before `session_start`, so a lazy
  package's flags do not exist for that process (`Unknown option`, exit 1). Config-file equivalents still work.
  Accepted by aemonge 2026-12-03 until pi offers a late flag path.
- Keyboard shortcuts of lazy packages: inert while the load runs (pi binds them right after `session_start` resolves).
- Non-POSIX paths.

Anti-goals

- Behavior changes without an explicit `lazyPackages` entry.
- Loading a package both eagerly and lazily.
- A first turn that silently lacks `subagent` / `lens_diagnostics` / other lazy tools.

## Configuration

`~/.pi/agent/settings.json` — two disjoint lists:

```json
{
  "packages": ["../../projects/pi-lazy-packages"],
  "lazyPackages": ["npm:pi-lens", "npm:pi-transcript-ui", "npm:pi-subagents"]
}
```

- `packages` stays as-is (string `npm:<name>` entries); it only needs the loader's path.
- `lazyPackages` is the loader's only requirement. A lazy package is not declared in `packages`, so pi
  imports nothing from it eagerly; pi still keeps it installed because `~/.pi/agent/npm/package.json` lists it
  (never `pi remove` a lazy package; update with `npm update <name> --cwd ~/.pi/agent/npm`).
- Disjoint: the same source in both lists (string or object form in `packages`) → notify + skip, which avoids a
  double load.

Consistency guard, evaluated at `session_start`:

| Case | Action |
|---|---|
| Listed in `lazyPackages` and in `packages` | notify + skip — `also in packages (remove it there or here)` |
| Listed, but not installed (no `npm/node_modules/<name>/package.json`) | notify + skip |
| Package has no extension entry (no `pi.extensions`, no `extensions/`) | notify + skip |

Also skipped with a warning: non-string entries, non-`npm:` sources, a second listing of the same source.

S5 (answered 2026-12-03): unknown keys survive parsing and `pi.getSettings()`, but `pi config` collapses an
object entry to a bare string when no resource key remains (`config-selector.js:500-503`), dropping them.
The explicit list stays.

## How it works

1. **Factory**: registers handlers only. No I/O, no timers (pi may run factories in invocations
   that never start a session).
2. **`session_start`** (any `reason`; each runtime instance loads once — `/reload` rebuilds the
   runtime and re-runs this):
   - read `lazyPackages` from `pi.getSettings()` (exists in 1.7.0; merged global + project) — the only list that
     decides what loads; `packages` is read only for the guard;
   - resolve `npm:<name>` → `<agentDir>/npm/node_modules/<name>` via `getAgentDir()` (strip a `@version` suffix);
   - find extension entries, matching pi's resource loader: `package.json` → `pi.extensions` (`+`/`-` entries dropped,
     `!` entries exclude the paths they match; globs relative to the package root; a file is used as-is); a directory entry → its own
     `package.json` `pi.extensions` if set, else `index.ts` over `index.js`, else the direct `*.ts`/`*.js`
     files in readdir order and subdirectories by the same rule; no `pi.extensions` and no other declared
     resource → the conventional `extensions/` directory by the same rule; else nothing (guard above);
   - packages fastest first by the previous launch's timings (first launch: listed order), then for each
     entry, in listed order: `await import(absolutePath)`, then `mod.default(latePi)` with the
     loader's own `pi` — there is no public per-extension loader API. `latePi` is a `Proxy` over `pi` whose
     `on("session_start", h)` records `h`; after the factory returns, each recorded handler is called with
     the loader's own `(event, ctx)`. The replay is required: pi snapshots handlers before an emission
     (`runner.js:88-90`), so late-registered `session_start` handlers never fire otherwise (S1);
   - the loader itself must stay a `.ts` file: pi's jiti transpiles it and rewrites its `import()` to jiti's
     importer (alias map, virtual modules, TS). A `type:module` `.js`/`.mjs` loader imports natively and fails
     on `.ts` entries and bare `@earendil-works/*` specifiers (spike-verified);
   - one status line while loading (`ctx.ui.setStatus`), cleared when done;
   - **2b. `resources_discover`** (pi fires it once `session_start` resolves): return the skills, prompts and themes
     of each planned package — pi loads them and rebuilds the system prompt. Same rule as pi per type: declared
     paths that exist, else the conventional `skills/`, `prompts/`, `themes/` directory when the manifest declares
     no field at all.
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

## Spike results (2026-12-03, pi 1.7.0, Node 26.13.1; throwaway harness, nothing committed)

| # | Verdict | Evidence |
|---|---|---|
| S1 | Fails as designed; replay forced (How it works) | sentinel handler never fired; without replay `subagent_supervisor` missing, lens situational tools active, no `pi-lens-lsp` status or subagents widget; with replay all 7 handlers ran, UI and tool list identical to eager |
| S2 | Holds | `subagent` ran a child and `lens_diagnostics` answered in turn 1 via the loader's `pi`; own-tool logic is name-based |
| S3 | Works only through jiti — loader must be `.ts` | `.ts` loader loaded all three; the same code as `.mjs` failed all three (`Cannot find package '@earendil-works/pi-coding-agent'`, `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`) |
| S4 | Holds | `input +1102 ms → gate released +2418 ms → agent_start +2422 ms`; `agent-session.js:1561-1568` refreshes tools after the emit |
| S5 | Keep the list | see Configuration |

Also measured: runtime-ready 2.0–2.4 s eager → 0.96–1.05 s with the three heavy packages lazy (RPC
`PI_TIMING=1`, `-e` simulation); a factory run twice in one runtime does not throw (silent duplicates);
`pi.getActiveTools()` is refused during factory loading and fine in `session_start`; the pty probe cannot run
inside Devbox (no `/dev/ptmx`) — first render is measured on the host.

Decisions (aemonge, 2026-12-03): replay step approved; CLI-flag loss accepted; Verification uses the spec's
three packages.

## Verification

From `~/projects/pi-lazy-packages`:

```bash
npm run typecheck && npm test
# eager list must not contain the lazy packages and must contain pi-lazy-packages:
PI_TIMING=1 pi --mode rpc --no-session </dev/null 2>&1 | grep -A40 'Startup Timings: extensions'
# render-time proxy: createAgentSessionRuntime ≤ 1.5 s (1174 ms measured 2026-12-03 with 15 lazy packages,
# vs 1815–2400 ms all-eager the same morning). The Python pty probe was dropped at aemonge's request.
```

Plus, against the real config: RPC `{"type":"get_commands"}` lists a lazy package's skill (e.g. a pi-lens skill).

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

## Builder notes (resolved 2026-12-03)

- Entry resolution rules are pinned in How it works; `test/` pins them with fixture packages.
- Status line: key `lazy-packages`, text `loading <names>…`, cleared when done; shown only when something loads.
- Notifications: one warning per skipped entry (`<source>: <reason>`), one error per failed import, factory or
  replayed handler, one info note after the last entry (`lazy packages loaded: <names>`); nothing after `session_shutdown`.
- Loading stays sequential: imports are CPU-bound on one thread; no wall-clock gain measured to justify parallel.

## Known limits (2026-12-04 addendum)

- The load order comes from `~/.pi/agent/cache/pi-lazy-packages/timings.json`.
- A package that stalls once is demoted for the next launch only.
