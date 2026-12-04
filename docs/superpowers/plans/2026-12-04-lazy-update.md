Status: implemented 2026-12-04 — live validation pending (aemonge)

# Updates for lazy packages + README Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/lazy-update` (pi's own npm call for the lazy list), an "updated since last launch" toast, an "updates available" toast, and the README rewrite.

**Architecture:** `plan.ts` carries `name`/`version`; `load.ts` records versions and toasts diffs; new `update.ts` (npm runner + command) and `check.ts` (registry check) are wired in `index.ts`. Tests inject the runner and `fetch`.

**Tech Stack:** TypeScript, Node ≥ 22.19 native type stripping, `node:test`, `node:child_process` `spawn`, global `fetch`/`AbortSignal.timeout`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-04-lazy-update-design.md` (README part: `2026-12-04-fastest-first-design.md` § README).

## Global Constraints

- ponytail: minimal diff, nothing nobody asked for; no new dependencies; loader stays `.ts`; POSIX only.
- Without `lazyPackages`: no I/O, no UI call, no network (the empty-plan `return` precedes everything).
- The gate never waits for the registry check; nothing is ever installed without `/lazy-update`.
- npm arguments are exactly pi's `getNpmInstallArgs` (npm case): `install <specs> --prefix <realpath> --legacy-peer-deps --no-audit --no-fund`; specs are `name@latest`.
- `plan.ts` stays pure (no I/O beyond its manifest reads).

## Review Focus

- A package whose manifest has no `version` → no toast, skipped by the check, still timed and sorted.
- A timings file in the old number format → read as `{ ms }`, rewritten in the new format on the next load (Task 1 tests).
- `npmCommand` set to a wrapper (`["bun", "x", "npm"]`) → the wrapper is used verbatim (Task 2 test).
- `/lazy-update` run before `session_start` populated the plan (or with an empty list) → `nothing to update`, npm never spawned (Task 2 test).
- The registry check outliving a shutdown → guarded by `isShutdown()`; its rejection swallowed (by construction in `index.ts`; live check).
- `fetch` absent (old Node) → the check is skipped silently (by construction: `fetchImpl` undefined → return `[]`; stated in Task 3).

---

### Task 1: Remember versions; toast "updated since last launch"

**Files:**

- Modify: `plan.ts` (`LazyPackage` type; `load.push`)
- Modify: `load.ts` (`readTimings` shape, `measured` shape, the toast)
- Modify: `test/fixtures/agent/npm/node_modules/beta/package.json` (add `"version": "1.0.0"`)
- Test: `test/plan.test.ts`, `test/load.test.ts`, `test/loading.test.ts` (one line: its `pkg()` helper gains `name: source.slice(4)` — `name` is required on `LazyPackage`)

**Interfaces:**

- Produces: `LazyPackage = { source; name: string; dir; entries; resources; version?: string }` — `name` is the bare npm name (the existing `at > 0` split), `version` present only when the manifest's `version` is a string. Consumers: `load.ts` (Task 1), `update.ts`/`check.ts` (Tasks 2–3) read `name` and `version`.
- Timings file values: `Record<string, { ms: number; version?: string }>`; reader accepts a bare number as `{ ms }`.

- [x] **Step 1: Write the failing tests**

`test/plan.test.ts`: every `deepEqual` expectation on a `load` entry gains `name` (e.g. `name: "beta"`) and, for beta only, `version: "1.0.0"`; fixtures without a version carry no `version` key.

`test/load.test.ts` (reuse the env/`wire`/`timingsFile` pattern; each test cleans the file):
```ts
test("writes one timing per loaded package", …)            // existing: now also assert timings["npm:beta"].ms is finite and timings["npm:beta"].version === "1.0.0"
test("a bare number in the timings file is read as ms without version", async () => {
  writeFileSync(timingsFile, JSON.stringify({ "npm:beta": 5, "npm:gamma": 7 }));
  … wire(LAZY_SETTINGS) … session_start
  assert.ok(!notes.some((n) => n.message.startsWith("updated")));
  const after = JSON.parse(readFileSync(timingsFile, "utf8"));
  assert.equal(after["npm:beta"].version, "1.0.0");
  assert.deepEqual(after["npm:gamma"], { ms: 7 });           // kept, inert, upgraded to the new shape (the whole file is rewritten in it)
});
test("toasts when a package's version changed since the last launch", async () => {
  writeFileSync(timingsFile, JSON.stringify({ "npm:beta": { ms: 5, version: "0.9.0" } }));
  … wire(LAZY_SETTINGS) … session_start
  assert.ok(notes.some((n) => n.type === "info" && n.message === "updated since last launch: beta 0.9.0 → 1.0.0"));
});
test("no updated toast when the version is unchanged", async () => {
  writeFileSync(timingsFile, JSON.stringify({ "npm:beta": { ms: 5, version: "1.0.0" } }));
  … assert.ok(!notes.some((n) => n.message.startsWith("updated")));
});
```

- [x] **Step 2: Run `npm test` → record the failures** (the three new tests fail; plan.test.ts expectations fail on `name`).

- [x] **Step 3: Implement**

`plan.ts`: `const pkgName = at > 0 ? name.slice(0, at) : name;` used for `dir`; `load.push({ source, name: pkgName, dir, entries, resources, ...(typeof pkg?.version === "string" ? { version: pkg.version } : {}) })`; `pkg` typed `{ pi?: unknown; version?: unknown } | null`.
`load.ts`: `readTimings` keeps `{ ms, version? }` objects (finite `ms`, optional string `version`) and bare numbers as `{ ms }`; before the loop, `const changed = order.filter((p) => p.version && timings[p.source]?.version && timings[p.source].version !== p.version)` → one `notify(\`updated since last launch: ${changed.map((p) => \`${p.name} ${timings[p.source].version} → ${p.version}\`).join(", ")}\`, "info")` placed with the skip warnings; `measured[source] = { ms, ...(p.version ? { version: p.version } : {}) }`.

- [x] **Step 4: `npm run typecheck && npm test` → tsc 0; `tests 46 / pass 46 / fail 0`.**

- [x] **Step 5: Commit** — `git add plan.ts load.ts test/ docs/superpowers && git commit -m "feat: remember each lazy package's version and toast when it changed"`

---

### Task 2: `/lazy-update`

**Files:**

- Create: `update.ts`, `test/update.test.ts`
- Modify: `index.ts` (register the command), `test/load.test.ts` (`wire()` captures commands; one test)

**Interfaces:**

- Produces: `export type NpmRunner = (command: string[], cwd: string) => Promise<{ code: number; stderr: string }>`; `export async function updateLazy(packages: { name: string; version?: string }[], agentDir: string, run: NpmRunner = runNpm, npmCommand: string[] = ["npm"]): Promise<string>`; `runNpm` spawns `command[0]` with `command.slice(1)` (`node:child_process` `spawn`, `shell: false`, piped stderr), resolves on close.
- Consumes: `LazyPackage.name/version` (Task 1); `pi.getSettings().npmCommand` — verify the key name in `node_modules/@earendil-works/pi-coding-agent/dist/core/settings-manager.js` (`getNpmCommand()`); non-empty array → used, else `["npm"]`.

- [x] **Step 1: Write the failing tests** (`test/update.test.ts`: a temp agent dir with `npm/node_modules/a/package.json` version `1.0.0` and `…/b/package.json` version `2.0.0`; a fake `run` that records its call and rewrites `a` to `1.1.0`):
```ts
test("installs name@latest for every package with pi's npm arguments", …)   // command ["npm","install","a@latest","b@latest","--prefix", realpathSync(npmRoot), "--legacy-peer-deps","--no-audit","--no-fund"], cwd realpathSync(npmRoot)
test("reports from → to and asks for /reload", …)                            // "updated: a 1.0.0 → 1.1.0 — /reload to apply" (b unchanged, not listed)
test("honors a configured npm command wrapper", …)                           // npmCommand ["bun","x","npm"] → command starts with those three
test("an empty list updates nothing and runs nothing", …)                    // "nothing to update"; run not called
test("a failing npm exits with stderr in the error", …)                      // code 1 → rejects, message contains the stderr tail
```
`test/load.test.ts`: `wire()` adds `registerCommand(name, options) { commands.push({ name, ...options }) }` and returns `commands`; test "registers /lazy-update" → `commands` holds `{ name: "lazy-update", handler: fn }` (do not invoke it).

- [x] **Step 2: Run `npm test` → the six fail (no command, no module).**

- [x] **Step 3: Implement** `update.ts` per the spec; `index.ts`: in the factory, `pi.registerCommand("lazy-update", { description: "Update the lazy packages with npm (name@latest), then /reload", handler: async (_args, ctx) => { try { ctx.ui.notify(await updateLazy(plan.load, getAgentDir(), undefined, npmCommand(pi)), "info"); } catch (e) { ctx.ui.notify(\`lazy-update: ${e instanceof Error ? e.message : String(e)}\`, "error"); } } })`. Re-read versions after the run from `join(agentDir, "npm", "node_modules", ...name.split("/"), "package.json")`; `realpathSync` on the npm root when it exists (pi's own symlink note).

- [x] **Step 4: `npm run typecheck && npm test` → `tests 52 / pass 52 / fail 0`.**

- [x] **Step 5: Commit** — `git add update.ts index.ts test/ && git commit -m "feat: /lazy-update updates the lazy list with pi's own npm call"`

---

### Task 3: "updates available" after the load

**Files:**

- Create: `check.ts`, `test/check.test.ts`
- Modify: `index.ts` (kick-off after the load), `test/load.test.ts` (fetch stub + one test)

**Interfaces:**

- Produces: `export async function checkUpdates(packages: { name: string; version?: string }[], fetchImpl: typeof fetch | undefined = globalThis.fetch, timeoutMs = 5000): Promise<string[]>`.
- Consumes: `LazyPackage.name/version`.

- [x] **Step 1: Write the failing tests** (`test/check.test.ts`, fake `fetchImpl`):
```ts
test("lists packages whose latest is newer, as name current → latest", …)   // a 1.0.0→1.1.0 listed; b 2.0.0→2.0.0 not; returns ["a 1.0.0 → 1.1.0"]
test("encodes scoped names like the registry expects", …)                    // url "https://registry.npmjs.org/@scope%2Fpkg/latest"
test("skips packages without a version, failed responses and network errors", …)  // !ok → skipped; rejecting fetch → skipped; no version → skipped; result []
test("no fetch available means no check", …)                                  // fetchImpl undefined → []
```
`test/load.test.ts`: at file top, `const realFetch = g.fetch; g.fetch = async () => ({ ok: false }); after(() => { g.fetch = realFetch; })`; test "offers available updates once the load is done" → within the test, `g.fetch = async () => ({ ok: true, json: async () => ({ version: "9.9.9" }) })`, run `session_start`, then poll `notes` (≤ 2 s) for `updates available: beta 1.0.0 → 9.9.9 — /lazy-update`; restore the stub in `finally`.

- [x] **Step 2: Run `npm test` → the five fail.**

- [x] **Step 3: Implement** `check.ts` per the spec (`Promise.all`, `AbortSignal.timeout(timeoutMs)`, `encode` as pi-fastboot's); `index.ts`: after `ready = loadLazy(…)`, `ready.then(() => checkUpdates(plan.load)).then((avail) => { if (avail.length && !shutdown) ctx.ui.notify(\`updates available: ${avail.join(", ")} — /lazy-update\`, "info"); }).catch(() => {});` — never returned, so `session_start` does not wait for it.

- [x] **Step 4: `npm run typecheck && npm test` → `tests 57 / pass 57 / fail 0` (the plan's 58 miscounted: 52 + 5).**

- [x] **Step 5: Commit** — `git add check.ts index.ts test/ && git commit -m "feat: toast available updates for the lazy list after the load"`

---

### Task 4: README rewrite (moved from `2026-12-04-fastest-first.md` Task 3)

**Files:**

- Modify: `README.md` (rewrite in place; `docs/demo.gif` stays the only recording)

- [x] **Step 1: Rewrite in the spec's order** — tagline; before/after table (first render: 1815–2400 ms all-eager → 1174 ms fifteen lazy → **566 ms** everything lazy, `createAgentSessionRuntime`, aemonge's machine 2026-12-04; typed while loading; widgets/status while loading; eager packages 19 → 5 → 1); the gif; **The Load UI** story (footer `loading …`, cheap packages pop in, toast, the typed prompt that waits and runs with every tool, the two new toasts); what is safe to lazy + Config (example = aemonge's live all-lazy list with the `git:` themes package kept in `packages`; caveat: the editor swaps in after the first frame); **Updating** (two lists, two updaters: `pi update` for `packages`, `/lazy-update` for `lazyPackages` — pi's own npm call, `name@latest`, `/reload` to apply; never `pi install` a lazy package; "updates available" and "updated since last launch" toasts); How it works (fastest-first, timings file); Known limits; Development (`<final test count>`) and Verify (launch twice; the timings file; `/lazy-update`).
Voice: the tagline's, louder; every number sourced (specs or aemonge's pastes).

- [x] **Step 2: Verify** — `grep -n '[0-9]\+ ms\|[0-9]\+ s\b' README.md` → every number traces to a spec or paste; `npm pack --dry-run 2>&1 | grep README.md`.

- [x] **Step 3: Commit** — `git add README.md && git commit -m "docs: README leads with the Load UI, the before/after and the two updaters"`

---

### Task 5: Review and close

- [x] `reviewer` on `git diff 5147961..HEAD`; Critical/Important → `worker`.
- [x] Both addenda `Status: implemented 2026-12-04`; plan ticks; commit `docs: lazy-update addendum implemented`.

## Review (2026-12-04, fresh-context reviewer)

- `cc8c727`, `30a5538`, `f7bb121`: APPROVE after one Important, fixed in `7175ece`: the startup registry check and `/lazy-update` now honor `PI_OFFLINE` like pi (`1`/`true`/`yes`, case-insensitive); an empty `npmCommand[0]` is rejected with pi's message before any spawn; the real spawn path is covered (a nonexistent binary, `process.execPath -e`). Minors documented in the README Known limits: "newer" is string inequality (a package installed ahead of `latest` is listed and `/lazy-update` installs `@latest` over it); a range in a lazy source is silently ignored; a bun/pnpm `npmCommand` wrapper receives npm's flags.
- `7175ece` + `07718c9` (README): APPROVE; README minors fixed in `d90d227` (toast order, unsourced latency wording, eager counts 19 → 5 → 1, range handling, `PI_OFFLINE` wording).
- Worker deviations from the plan, all approved: the plan's test count was 58, the real one 57; the plan's `checkUpdates(…, undefined)` test hit the default parameter — the test now sets `globalThis.fetch = undefined` instead; the whole timings file is rewritten in the new `{ ms, version }` shape (old bare numbers read as `{ ms }`); `test/loading.test.ts`'s `pkg()` helper gained `name`; the toast computation lives in an `updatedSince()` helper to keep `loadLazy` under the checker's complexity threshold.
- Process note: the `7175ece` worker run was aborted after implementing and before committing; main inspected the full diff, ran `tsc` + `npm test` (62/62) and committed it.
- Deferred minors (aemonge's call): no `ensureNpmProject` equivalent before `/lazy-update` (harmless — lazy packages only plan when installed, so the npm project exists); the `!shutdown` guard on the "updates available" toast is covered by the live check only.

## Hand-off (aemonge)

One validation: launch pi — "updates available" after the load if any; `/lazy-update` → from→to toast → `/reload`; next launch: "updated since last launch" once; `cat ~/.pi/agent/cache/pi-lazy-packages/timings.json` shows `{ ms, version }` per package. Push (6+ commits) and `0.1.1` are aemonge's.
