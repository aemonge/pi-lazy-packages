Status: implemented 2026-12-03

# pi-lazy-packages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the opt-in lazy loader: packages listed in `lazyPackages` (object form, `"extensions": []`) load after `session_start` with their `session_start` handlers replayed, and the first agent turn waits for them.

**Architecture:** Three small modules. `plan.ts` turns settings into a fully resolved plan (what to load, what to skip and why) — pure, filesystem-only, no `pi`. `load.ts` executes a plan against a `pi` object: notify skips, import each entry, run the factory through a Proxy that records `session_start` handlers, replay them — never rejects. `index.ts` wires both into the three hooks.

**Tech Stack:** TypeScript (erasable syntax only — tests and fixtures run under Node's native type stripping), `node:test`, `node:fs` (`globSync`, `readdirSync`), pi 1.7.0 types from `@earendil-works/pi-coding-agent`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-03-lazy-packages-design.md` (read How it works, Spike results, Builder notes).

## Global Constraints

- No new dependencies. No edits to `~/.pi/agent/settings.json`, no `pi install`, nothing published.
- `lazyPackages` absent or empty → zero UI calls and no filesystem I/O beyond `pi.getSettings()` / `getAgentDir()`.
- `index.ts` stays a `.ts` file (pi's jiti rewrites `import()` only inside modules it transpiles).
- Tests: `npm test` = `node --test test/*.test.ts`; types: `npm run typecheck` (`tsc --noEmit`, strict). Both green before every commit.
- Imports inside the package use explicit `.ts` extensions (`allowImportingTsExtensions`).
- POSIX absolute paths only. Conventional commits (`feat:`, `docs:`, `test:`).
- Worker rules: minimal diff, logic-only TDD (test first, watch it fail, make it pass), stay inside the listed files.
- Tasks run in order 0 → 1 → 2 → 3 → 4 with one worker at a time: Task 2 imports Task 1's type and both share the fixture tree.

## Review Focus

1. Same package listed twice in `lazyPackages` → second occurrence skipped, loaded once (Task 1, "listed twice").
2. `session_shutdown` during a load → loading stops before the next entry and nothing is notified (Task 2, "shutdown mid-load").
3. Project settings replaced the personal `packages` array → membership is checked against that merged array only (Task 1, "not in packages").
4. Entry module without a default-export function → one error, the remaining packages still load (Task 2, "no default export").
5. Directory entry holding both `index.ts` and `index.js` → `index.ts` wins (Task 1, fixture `manifest-dir-index`).

---

### Task 0: Spec status

**Files:** Modify `docs/superpowers/specs/2026-12-03-lazy-packages-design.md:1`

- [x] **Step 1:** Change line 1 to `Status: in progress` and commit `docs: mark lazy-packages design in progress`.

### Task 1: `plan.ts` — resolve what to load

**Files:**
- Create: `plan.ts`
- Test: `test/plan.test.ts`
- Fixtures: `test/fixtures/agent/npm/node_modules/<name>/…` (see step 1)

**Interfaces:** Produces
```ts
export type LazyPackage = { source: string; dir: string; entries: string[] };
export type LazySkip = { source: string; reason: string };
export type LazyPlan = { load: LazyPackage[]; skip: LazySkip[] };
export function resolveLazyPlan(settings: { packages?: unknown; lazyPackages?: unknown }, agentDir: string): LazyPlan;
```
Reason strings, exact: `not a string`, `not in packages`, `unsupported source (only npm:)`,
`still eager (set "extensions": [])`, `already listed`, `not installed`, `no extension entry`.

- [x] **Step 1: Create the fixture tree** under `test/fixtures/agent/npm/node_modules/` (each `package.json` has `"name"` and the listed `pi` field):

| fixture | package.json `pi` | files | expected entries (relative to the fixture dir) |
|---|---|---|---|
| `manifest-file` | `{"extensions":["./index.ts"]}` | `index.ts` | `index.ts` |
| `manifest-dir-index` | `{"extensions":["./src"]}` | `src/index.ts`, `src/index.js` | `src/index.ts` |
| `manifest-dir-flat` | `{"extensions":["./ext"]}` | `ext/a.ts`, `ext/b.js`, `ext/c.txt`, `ext/.hidden.ts`, `ext/node_modules/x.ts`, `ext/sub/index.js`, `ext/sub/notes.txt` | `ext/a.ts`, `ext/b.js`, `ext/sub/index.js` |
| `manifest-glob` | `{"extensions":["./ext/*.ts","!./ext/skip.ts"]}` | `ext/one.ts`, `ext/skip.ts`, `ext/two.ts` | `ext/one.ts`, `ext/two.ts` |
| `dir-manifest` | `{"extensions":["./ext"]}` | `ext/package.json` with `{"pi":{"extensions":["./deep/first.ts","./missing.ts"]}}`, `ext/deep/first.ts` | `ext/deep/first.ts` |
| `conventional` | _(no `pi` key)_ | `extensions/index.js` | `extensions/index.js` |
| `skills-only` | `{"skills":["./skills"]}` | `extensions/index.ts`, `skills/s/SKILL.md` | _(none → `no extension entry`)_ |
| `no-entry` | `{"extensions":[]}` | — | _(none)_ |
| `alpha` | `{"extensions":["./index.ts"]}` | `index.ts` (content in step 1b) | `index.ts` |
| `beta` | `{"extensions":["./index.js"]}` | `index.js` (step 1b) | `index.js` |
| `@scope/pkg` | `{"extensions":["./index.ts"]}` | `index.ts` (empty file) | `index.ts` |
| `plain` | `{"extensions":["./index.js"]}` | `index.js` (empty file) | `index.js` |

  **1b. Loading fixtures** (ESM, erasable syntax; log through `(globalThis as any).__lazyLog`): `alpha/index.ts` default-exports `(pi) => { log("alpha:factory"); pi.on("session_start", (ev, ctx) => log(`alpha:start:${ev.reason}:${ctx === (globalThis as any).__lazyCtx}`)); pi.on("input", () => {}); pi.registerTool({ name: "alpha_tool" }) }`; `beta/index.js` is the same in JavaScript with `beta` labels and no `input` handler.

- [x] **Step 2: Write the failing tests** in `test/plan.test.ts` (`AGENT = join(import.meta.dirname, "fixtures/agent")`, `dir = (n) => join(AGENT, "npm/node_modules", n)`, compare entry lists with `.sort()` on both sides since directory discovery follows readdir order):
  - "absent or empty lazyPackages → empty plan": `{}` and `{ packages: ["npm:alpha"], lazyPackages: [] }` → `{ load: [], skip: [] }`.
  - "string-form package is still eager": `{ packages: ["npm:manifest-file"], lazyPackages: ["npm:manifest-file"] }` → `load: []`, `skip: [{ source: "npm:manifest-file", reason: "still eager (set \"extensions\": [])" }]`.
  - "object form with extensions [] loads the manifest file entry": `{ packages: [{ source: "npm:manifest-file", extensions: [] }], lazyPackages: ["npm:manifest-file"] }` → `load: [{ source: "npm:manifest-file", dir: dir("manifest-file"), entries: [dir("manifest-file/index.ts")] }]`, `skip: []`.
  - "object form without extensions [] is still eager": `{ source, extensions: ["./index.ts"] }` and `{ source }` → both `still eager`.
  - "not in packages": `lazyPackages: ["npm:alpha"]`, `packages: []` → `not in packages`.
  - "unsupported source": `packages: ["git:github.com/x/y"]`, `lazyPackages: ["git:github.com/x/y"]` → `unsupported source (only npm:)`.
  - "scoped name and @version suffix resolve to the package dir": `packages: [{ source: "npm:@scope/pkg@1.2.3", extensions: [] }, { source: "npm:plain@2.0.0", extensions: [] }]`, `lazyPackages: ["npm:@scope/pkg@1.2.3", "npm:plain@2.0.0"]` → `load` dirs `dir("@scope/pkg")` and `dir("plain")`.
  - "listed twice loads once": `lazyPackages: ["npm:alpha", "npm:alpha"]` (object form in `packages`) → `load` has one `alpha`, `skip` has `{ source: "npm:alpha", reason: "already listed" }`.
  - "not installed": `packages: [{ source: "npm:missing-dir", extensions: [] }]` → `not installed`.
  - "no extension entry": `skills-only` and `no-entry` (object form) → `no extension entry`.
  - "non-string entries": `lazyPackages: [42]` → `{ source: "42", reason: "not a string" }`.
  - "entry discovery matches pi's resource loader": for `manifest-dir-index`, `manifest-dir-flat`, `manifest-glob`, `dir-manifest`, `conventional` assert the sorted relative entries from the table.

- [x] **Step 3: Run** `node --test test/plan.test.ts` — Expected: FAIL, `Cannot find module` / `plan.ts`.
- [x] **Step 4: Implement `resolveLazyPlan`** in `plan.ts`:
  - `lazyPackages` not an array → `{ load: [], skip: [] }`. Iterate its values in order; non-strings → `not a string` (source `String(value)`); already seen → `already listed`.
  - Find the `packages` entry (string equal to the source, or object with `source === source`). Missing → `not in packages`. Source not starting with `npm:` → `unsupported source`. Entry is a string, or object whose `extensions` is not an empty array → `still eager`.
  - `name = source.slice(4)`; if `name.lastIndexOf("@") > 0` drop from that `@`. `dir = join(agentDir, "npm", "node_modules", name)`. No readable `package.json` → `not installed`.
  - `findEntries(dir)`: `manifest = pkg.pi ?? {}`; `declared = ["extensions","skills","prompts","themes"].some(k => Array.isArray(manifest[k]) && manifest[k].length > 0)`. If `manifest.extensions` is a non-empty array: keep string entries not starting with `!`, `+`, `-`; expand each with `globSync(entry, { cwd: dir })` and collect. Else if `!declared` and `dir/extensions` exists: collect that directory. Else `[]`.
  - `collect(path)`: file → `[path]` (any extension); directory → `autoDir(path)`: its own `package.json` `pi.extensions` (non-empty string array, each resolved and collected, missing paths dropped) → else `index.ts` → else `index.js` → else `readdirSync(withFileTypes)` in order, skipping names starting with `.` and `node_modules`: `.ts`/`.js` files kept, subdirectories via `autoDir`. Dedupe, keep first-seen order.
  - Empty entries → `no extension entry`; else push `{ source, dir, entries }`. `shortcut: no .gitignore awareness and no node_modules exclusion inside globs, upgrade if a package relies on either.`
- [x] **Step 5: Run** `npm test && npm run typecheck` — Expected: PASS, 12 tests.
- [x] **Step 6: Commit** `feat: resolve the lazy package plan from settings`.

### Task 2: `load.ts` — load entries and replay `session_start`

**Files:**
- Create: `load.ts`
- Test: `test/loading.test.ts`
- Fixtures: `test/fixtures/lazy/{throws/index.ts,badstart/index.ts,noexport/index.ts}` (no package.json needed — tests pass entry paths directly; Task 1 wrote `alpha` and `beta` under the agent tree)

**Interfaces:** Consumes `LazyPlan` (type import from `./plan.ts`). Produces
```ts
export async function loadLazy(pi: ExtensionAPI, plan: LazyPlan, ev: SessionStartEvent, ctx: ExtensionContext, isShutdown: () => boolean = () => false): Promise<void>
```
Never rejects. Types `ExtensionAPI`, `SessionStartEvent`, `ExtensionContext` from `@earendil-works/pi-coding-agent` (if a type is not exported from the root, derive it from `ExtensionAPI["on"]`'s parameters).

- [x] **Step 1: Write the fixture modules** (ESM, erasable syntax): `throws/index.ts` default export throws `new Error("boom")`; `badstart/index.ts` factory registers a `session_start` handler that throws `new Error("late boom")`; `noexport/index.ts`: `export const x = 1;`.
- [x] **Step 2: Write the failing tests** in `test/loading.test.ts`. Harness: `fakePi()` = `{ on(event, h) { (handlers[event] ||= []).push(h); return () => {} }, registerTool(t) { tools.push(t.name) } }`; `fakeCtx()` records `setStatus(key, text)` pairs and `notify(message, type)` pairs; `pkg(name, entries)` builds a `LazyPackage` with `entries` as absolute fixture paths; `ev = { type: "session_start", reason: "startup" }`; reset `__lazyLog` per test.
  - "empty plan makes no UI calls": `load: [], skip: []` → no statuses, no notes.
  - "skips are warned before anything loads": one skip + `alpha` → first note is `{ message: "npm:x: no extension entry", type: "warning" }`, `alpha` loaded after.
  - "loads in order and replays session_start with the loader's event and ctx": `[alpha, beta]` → `__lazyLog` equals `["alpha:factory", "alpha:start:startup:true", "beta:factory", "beta:start:startup:true"]` (`__lazyCtx` set to the ctx passed in); statuses equal `[["lazy-packages", "loading alpha, beta…"], ["lazy-packages", undefined]]`.
  - "non-session_start handlers register directly on pi": `handlers.input.length === 1` after loading `alpha`; `tools` contains `alpha_tool`.
  - "import failure is reported and loading continues": `pkg("npm:x", [join(fixtures, "nope/index.ts"), alphaEntry])` → one `{ type: "error" }` note containing `nope/index.ts`, then `alpha:factory` in the log.
  - "factory throw is reported and loading continues": `[throws, alpha]` → error note containing `boom`, `alpha` loaded.
  - "replayed handler throw is reported, not fatal": `[badstart, alpha]` → error note containing `late boom`, `alpha` loaded.
  - "no default export": `[noexport]` → error note containing `no default export`.
  - "shutdown mid-load stops silently": `isShutdown = () => __lazyLog.includes("alpha:factory")` with `[alpha, beta]` and no skips → `beta` never loaded, `notes` empty, statuses end with `["lazy-packages", undefined]`.
- [x] **Step 3: Run** `node --test test/loading.test.ts` — Expected: FAIL, `Cannot find module` / `load.ts`.
- [x] **Step 4: Implement `loadLazy`** in `load.ts`:
  - `notify = (message, type) => { if (!isShutdown()) ctx.ui.notify(message, type) }`.
  - For each `plan.skip` in order: `notify(`${source}: ${reason}`, "warning")`. If `plan.load` is empty → return.
  - `ctx.ui.setStatus("lazy-packages", `loading ${names.join(", ")}…`)` with `names` = sources without the `npm:` prefix; clear with `ctx.ui.setStatus("lazy-packages", undefined)` in `finally`.
  - For each package, each entry (listed order): `if (isShutdown()) return;` then `try`: `const mod = await import(entry)`; `typeof mod.default !== "function"` → `notify(`${source}: ${entry} has no default export`, "error")`; else `const deferred = []`, `await mod.default(lateApi(pi, deferred))`, then for each recorded handler `try { await handler(ev, ctx) } catch (e) { notify(`${source}: ${entry}: ${message(e)}`, "error") }`. Outer `catch (e)` → `notify(`${source}: ${entry}: ${message(e)}`, "error")` and continue. `message(e) = e instanceof Error ? e.message : String(e)`.
  - `lateApi(pi, deferred)`: `new Proxy(pi, { get(target, prop) { if (prop === "on") return (event, handler) => { if (event === "session_start") deferred.push(handler); return target.on(event, handler) }; const v = target[prop]; return typeof v === "function" ? v.bind(target) : v } })`. One-line comment: why the replay exists (pi snapshots handlers before an emission).
- [x] **Step 5: Run** `npm test && npm run typecheck` — Expected: PASS, 21 tests.
- [x] **Step 6: Commit** `feat: load lazy entries and replay their session_start handlers`.

### Task 3: `index.ts` wiring and the default no-op

**Files:**
- Modify: `index.ts`
- Modify: `test/load.test.ts`

**Interfaces:** Consumes Task 1 and 2. Produces the default export `(pi: ExtensionAPI) => void` registering `session_start`, `before_agent_start`, `session_shutdown`.

- [x] **Step 1: Write the failing tests** in `test/load.test.ts` (keep the existing factory test). Harness: `wire(settings)` returns `{ pi, handlers, ctx }` where `pi.on` records handlers, `pi.getSettings = () => settings`; `ctx.ui` records statuses and notes.
  - "loader entry stays .ts": every `JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"))).pi.extensions` entry ends with `.ts` (comment: jiti rewrites `import()` only inside modules it transpiles).
  - "without lazyPackages the hooks are a no-op": `wire({})` → `await handlers.session_start[0](ev, ctx)` resolves; `ctx.ui` has no statuses and no notes; `await handlers.before_agent_start[0](ev, ctx)` resolves.
  - "end to end against the fixture agent dir": set `process.env.PI_CODING_AGENT_DIR = AGENT` (restore in `finally`); `wire({ packages: [{ source: "npm:alpha", extensions: [] }, { source: "npm:beta", extensions: [] }, "npm:manifest-file" ], lazyPackages: ["npm:alpha", "npm:beta", "npm:manifest-file"] })` → after `session_start`: `__lazyLog` equals `["alpha:factory", "alpha:start:startup:true", "beta:factory", "beta:start:startup:true"]`, notes equal `[{ message: "npm:manifest-file: still eager (set \"extensions\": [])", type: "warning" }]`, statuses end cleared, `handlers.input.length === 1`.
  - "session_shutdown before start loads nothing": call `handlers.session_shutdown[0]({ type: "session_shutdown", reason: "quit" })` first, then `session_start` → `__lazyLog` empty, notes empty.
- [x] **Step 2: Run** `npm test` — Expected: the three new tests FAIL.
- [x] **Step 3: Rewrite `index.ts`**: top comment (design path; must stay `.ts` — jiti); `import { getAgentDir } from "@earendil-works/pi-coding-agent"` plus `import type { ExtensionAPI }`; `import { resolveLazyPlan } from "./plan.ts"`; `import { loadLazy } from "./load.ts"`. Body: `let ready: Promise<void> | undefined; let shutdown = false;` — `pi.on("session_start", (ev, ctx) => (ready = loadLazy(pi, resolveLazyPlan(pi.getSettings(), getAgentDir()), ev, ctx, () => shutdown)))`; `pi.on("before_agent_start", async () => { await ready })`; `pi.on("session_shutdown", () => { shutdown = true })`. Comment on `session_start`: settings are read once per runtime; `/reload` rebuilds the runtime and runs this again.
- [x] **Step 4: Run** `npm test && npm run typecheck` — Expected: PASS, 26 tests.
- [x] **Step 5: Smoke** from the repo: `pi --mode rpc --no-session --no-extensions -e "$PWD/index.ts" </dev/null` — Expected: exit 0, stderr free of `pi-lazy-packages` warnings.
- [x] **Step 6: Commit** `feat: load lazy packages after session_start and gate the first turn`.

### Task 4: README — superseded by Task 7 (the object form is gone)

**Files:** Modify `README.md`

- [ ] **Step 1:** Replace the `Status:` line with a **Config** section (the JSON shape from the spec, one sentence on both pieces and on the guards), a **Known limits** list (lazy packages' CLI flags do not exist for that process; their tools/commands/errors are attributed to `pi-lazy-packages`; POSIX only; loader stays `.ts`; same-name tools across lazy packages overwrite silently), and a **Verify** section with the spec's Verification commands and the note that the pty probe runs on the host.
- [ ] **Step 2: Commit** `docs: configure and verify pi-lazy-packages`.

---

## Addendum (2026-12-03, aemonge): disjoint lists, native resources, loaded notification

Decision: `packages` stays as-is (string form) and `lazyPackages` is the loader's only requirement. The two
lists are **disjoint**: a lazy package is not declared in `packages`, so pi imports nothing from it; pi still
keeps it installed because `~/.pi/agent/npm/package.json` lists it (never `pi remove` a lazy package). The
loader restores the package's non-extension resources natively through `resources_discover`, which pi fires
right after `session_start`. The object form is no longer used. Rulings carried into these tasks: `!` entries are
exclusion globs (Task 1), declared-resource and directory-discovery fidelity (Tasks 1b/1c), tests copy the
fixture tree to a temp dir (Tasks 2/3), end-to-end test is `.js`-only (Task 3).

### Task 5: `plan.ts` — disjoint lists and native resources

**Files:** Modify `plan.ts`, `test/plan.test.ts`; fixtures under `test/fixtures/agent/npm/node_modules/` (`git add -f`).

**Interfaces:** Produces `LazyPackage = { source; dir; entries: string[]; resources: { skills: string[]; prompts: string[]; themes: string[] } }`.
Reason strings: `not a string`, `unsupported source (only npm:)`, `also in packages (remove it there or here)`, `already listed`, `not installed`, `no extension entry`.

- [x] Tests first: (a) `lazyPackages: ["npm:beta"]` with `packages: []` → loads (the old `not in packages` test is replaced); (b) same source in both lists (string or object form) → skipped `also in packages (remove it there or here)`; (c) fixture `with-resources` (`pi.skills: ["./skills"]`, `pi.prompts: ["./prompts/review.md"]`, `pi.themes: ["!./themes/dark.json"]`, files `skills/s/SKILL.md`, `prompts/review.md`, `themes/dark.json`, `themes/light.json`) → `resources.skills = [<root>/skills]`, `prompts = [<root>/prompts/review.md]`, `themes = []` (manifest declares themes, so no conventional fallback); (d) fixture `conventional` gains `skills/c/SKILL.md` → `resources.skills = [<root>/skills]`; (e) `skills-only` (declares `skills`) → `resources.skills` = its declared path, prompts/themes empty.
- [x] Implement: drop the `packages` membership requirement; skip when the source appears in `packages` in either form. `resources` follows pi's rule per type: a validated manifest field present → its string entries resolved against the root and kept when they exist (entries starting with `!` or `-` dropped, a leading `+` stripped); when the manifest declares no field at all → the conventional `skills/`, `prompts/`, `themes/` directories that exist; otherwise empty. Watch (a)–(e) fail, then pass.
- [x] `npm run typecheck && npm test` → 33 tests, 0 fail. Commit `feat: lazy packages live outside packages and keep their native resources`.

### Task 6: `index.ts` + `load.ts` — `resources_discover` and the loaded notification

**Files:** Modify `index.ts`, `load.ts`, `test/load.test.ts`, `test/loading.test.ts`; fixture `beta` gains `"skills": ["./skills"]` and `skills/b/SKILL.md`.

- [x] Tests first: `test/load.test.ts` — after `session_start`, the `resources_discover` handler returns `{ skillPaths: [<beta copy>/skills], promptPaths: [], themePaths: [] }`; with no `lazyPackages` it returns empty arrays; the end-to-end notes become `[{ 'npm:manifest-file: still eager (set "extensions": [])', warning }, { 'lazy packages loaded: beta', info }]`. `test/loading.test.ts` — "loaded notification after the last entry": notes end with `{ message: 'lazy packages loaded: alpha, beta', type: 'info' }`; empty plan → no notification; shutdown mid-load → no notification.
- [x] Implement: `index.ts` keeps the plan from `session_start` in a closure and registers `pi.on("resources_discover", () => ({ skillPaths, promptPaths, themePaths }))` from `plan.load` (flattened, deduped; empty arrays when nothing is planned). `load.ts` ends with `notify(`lazy packages loaded: ${names.join(", ")}`, "info")` after the last entry, only when at least one package was planned and not shut down.
- [x] `npm run typecheck && npm test` → 36 tests, 0 fail; smoke command exit 0. Commit `feat: hand lazy packages' skills, prompts and themes to pi and announce the load`.

### Task 7: docs

**Files:** Modify `README.md`, `.gitignore`, the spec's Configuration / How it works / Non-goals / Verification sections, this plan's checkboxes.

- [x] README: Config (two disjoint lists, the five-line example), Known limits (CLI flags and keyboard shortcuts of lazy packages do not exist until `/reload`; tools/commands/errors are attributed to `pi-lazy-packages`; `pi config`/`pi update` do not see lazy packages, keep them installed; POSIX only; loader stays `.ts`), Verify (spec commands; pty on the host).
- [ ] `.gitignore`: append `!test/fixtures/agent/npm/node_modules/` after `node_modules/`; prove with `git check-ignore -v test/fixtures/agent/npm/node_modules/alpha/index.ts` (no match). Not done: `.gitignore` is a read-only bind mount inside Devbox; to append from the host: `!test/fixtures/agent/npm/node_modules/` after `node_modules/`.
- [x] Spec: Configuration shows the disjoint lists; How it works step 2 reads `lazyPackages` only, step 2b hands resources to pi via `resources_discover`; Non-goals gain the shortcut limit; Verification adds the RPC `get_commands` check for a lazy package's skill. Commit `docs: lazy packages as a disjoint list with native resources`.

---

## Rulings (execution)

- Task 1: `!` entries are exclusion globs (pi's `applyPatterns`), not sources; `+`/`-` entries are dropped.
- Task 1b: declared-resource rule matches pi — a validated field counts as declared even when empty, so `pi.extensions: []` never falls back to the conventional `extensions/` dir.
- Task 1c: directory discovery matches pi — a subdirectory is only resolved (nested manifest / `index`), never listed; symlinks are resolved and classified by their target.
- Tasks 2/3: tests copy the fixture tree to a temp dir because Node refuses to type-strip `.ts` under `node_modules`.
- Task 3: the end-to-end test is `.js`-only (`npm:beta`).
- Task 5: `!` entries inside a kept declared resource directory are dropped, not applied.
- Task 5: edit boundary extended to two ripple edits (`resources` added to the `pkg()` fixtures in `test/load.test.ts` and `test/loading.test.ts`).
- Task 6: fixture `beta` declares a skill (`"skills": ["./skills"]`); one `plan.test.ts` assertion updated.
- Task 7: shortcut limit reworded to "inert while the load runs" — pi binds shortcuts after `session_start` resolves (`setupExtensionShortcuts` follows the awaited `session_start` emit).

## Review (2026-12-03, fresh-context reviewer on 6441323..6b49168)

- Spec compliance ✅, code quality ✅ (255 lines).
- Fixed (4d18f1b): the both-lists guard now also unions the user-level `settings.json` `packages`, because
  `pi.getSettings()` is the merged view where a project array replaces the global one (37 tests).
- Pending host: `.gitignore` re-include of the fixture tree (read-only bind mount inside Devbox).
- Deferred minors (aemonge's call): `!` entries match full paths only (no basename / `+path`/`-path`
  semantics); no BOM strip on package.json; dead `typeof` guards in plan.ts; the temp-dir copy in
  test/load.test.ts is no longer needed; the declared-resources test lacks a positive themes entry; the
  "no default export" test does not assert the remaining package loads; no test for errors raised after a
  mid-load shutdown; README note on legacy global installs.

## After the tasks (orchestrator, not a worker)

1. `reviewer` on `git diff main`; `worker` fixes anything Critical/Important.
2. Verification in Devbox: `npm run typecheck && npm test`, the smoke command, then — after aemonge approves the exact `~/.pi/agent/settings.json` diff (one line: the loader path appended to `packages`; aemonge's `packages`/`lazyPackages` lists are already live) — the `PI_TIMING=1` eager list, plus an RPC run against the real config: `get_commands` lists a lazy package's skill, a turn-1 prompt gated then calling `lens_diagnostics` and `subagent`, the `lazy packages loaded` notification, no `extension_error`. aemonge runs `python3 scripts/pty-probe.py` on the host and the live-session checks; output is pasted into the final report. Spec status → `implemented`.
