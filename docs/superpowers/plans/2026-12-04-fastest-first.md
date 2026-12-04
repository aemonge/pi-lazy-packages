Status: implemented 2026-12-04 (its Task 3 moved to the lazy-update plan, where it landed as Task 4)

# Fastest-first loading + README rewrite Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Load lazy packages fastest-first by the previous launch's measured times, then rewrite the README to lead with the Load UI and a before/after.

**Architecture:** `load.ts` gains three small functions (read, rank/sort, measure+write) around the existing sequential loop; the timings file lives at `<agentDir>/cache/pi-lazy-packages/timings.json` (its directory is created on write). `plan.ts` and `index.ts` do not change. README is a rewrite in place.

**Tech Stack:** TypeScript, Node ≥ 22.19 native type stripping, `node:test`, no new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-04-fastest-first-design.md` (addendum to `2026-12-03-lazy-packages-design.md`).

## Global Constraints

- ponytail: minimal diff, no abstraction or options nobody asked for; no new dependencies.
- The loader stays a `.ts` file; POSIX paths only.
- Without `lazyPackages`: no I/O, no UI call (the empty-plan `return` stays before any file access).
- Timings: per package `source`, integer ms, last value only — no averaging, no per-entry timing, no status counter.
- Unmeasured packages load last; listed order is the tiebreak (stable sort).
- Write is best effort and silent; no write when shutdown cut the load.

## Review Focus

- Read-only home or a directory at the timings path → the read, and the `mkdir` or write, throw inside their own `try` → load still completes, toast still shown (Task 1, test 5).
- No `cache/` dir yet (fresh install) → created on write, the timings persist ("writes one timing per loaded package" starts without `cache/`).
- Shutdown mid-load → no file written (pinned: the shutdown test in `test/loading.test.ts` asserts the file does not exist after a cut load).
- `/reload` re-runs `session_start` → reads the file the previous load wrote in the same process → sorted (not separately tested; live check).
- A package removed from `lazyPackages` → stale keys are kept and inert (only current sources are looked up).
- `performance.now()` exists in Bun and Node ≥ 22 globals; no import.

---

### Task 1: Fastest-first by last launch's timings

**Files:**

- Modify: `load.ts` (whole `loadLazy` body; three helpers below it)
- Modify: `test/loading.test.ts` (3 lines of isolation only — it calls `loadLazy` directly and must never touch the real agent dir)
- Test: `test/load.test.ts` (append five tests; reuse `wire`, `agentCopy`, `g.__lazyLog`, `ev`, `LAZY_SETTINGS`, and the `PI_CODING_AGENT_DIR` try/finally pattern of the end-to-end test)

**Interfaces:**

- Produces (not exported, module-private in `load.ts`): `readTimings(agentDir: string): Record<string, number>`, `rank(p: LazyPackage): number` closed over the timings, `writeTimings(agentDir: string, timings: Record<string, number>): void`; the file path is `join(agentDir, "cache", "pi-lazy-packages", "timings.json")` with `agentDir = getAgentDir()` (import from `@earendil-works/pi-coding-agent`, as `index.ts` does).
- `loadLazy`'s signature does not change.

- [x] **Step 1: Write the five failing tests** (fixture note found by the worker: the fixture agent's `settings.json` declares `packages: ["npm:alpha"]`, so alpha listed in `lazyPackages` is skipped as "also in packages" — after the `cpSync`, write `{"packages":[]}` to `join(agentCopy, "settings.json")` with a why-comment; plan.test.ts reads `AGENT`, not the copy, so it is unaffected. Second blocker, found by the worker: Node refuses to type-strip the fixture's `.ts` alpha under `node_modules` (ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING) — after the copy, `renameSync` the copy's alpha to `join(agentCopy, "alpha")` and `symlinkSync` it back into `npm/node_modules/alpha`; Node realpaths before that check, so the fixture stays the single source of truth. In `test/loading.test.ts`, after its copy: `process.env.PI_CODING_AGENT_DIR = tmp` and a `beforeEach` that removes `join(tmp, "cache", "pi-lazy-packages", "timings.json")`.) Each new test starts with `rmSync(timingsFile, { force: true })` and ends, in `finally`, by removing it again; `timingsFile = join(agentCopy, "cache", "pi-lazy-packages", "timings.json")`, `factories = () => g.__lazyLog.filter((m: string) => m.endsWith(":factory"))`, `settings = (lazyPackages: string[]) => ({ packages: [], lazyPackages })`)

```ts
test("loads fastest first by the previous launch's timings", async () => { /* env pattern */
  writeFileSync(timingsFile, JSON.stringify({ "npm:beta": 5, "npm:alpha": 900 }));
  const { handlers, ctx, notes } = wire(settings(["npm:alpha", "npm:beta"]));
  g.__lazyLog = []; g.__lazyCtx = ctx;
  await handlers.session_start[0](ev, ctx);
  assert.deepEqual(factories(), ["beta:factory", "alpha:factory"]);
  assert.equal(notes.at(-1)?.message, "lazy packages loaded: beta, alpha");
});

test("an unmeasured package loads after the measured ones", async () => { /* env pattern */
  writeFileSync(timingsFile, JSON.stringify({ "npm:beta": 900 }));
  // alpha has no timing: even though beta is slow, measured beats unmeasured.
  ... assert.deepEqual(factories(), ["beta:factory", "alpha:factory"]);
});

test("writes one timing per loaded package", async () => { /* env pattern */
  const { handlers, ctx } = wire(LAZY_SETTINGS);  // beta loads, missing-dir is skipped
  g.__lazyLog = []; g.__lazyCtx = ctx;
  await handlers.session_start[0](ev, ctx);
  const timings = JSON.parse(readFileSync(timingsFile, "utf8"));
  assert.deepEqual(Object.keys(timings), ["npm:beta"]);
  assert.ok(Number.isFinite(timings["npm:beta"]) && timings["npm:beta"] >= 0);
});

test("a malformed timings file is ignored and replaced", async () => { /* env pattern */
  writeFileSync(timingsFile, "not json");
  const { handlers, ctx } = wire(settings(["npm:alpha", "npm:beta"]));
  ... await handlers.session_start[0](ev, ctx);
  assert.deepEqual(factories(), ["alpha:factory", "beta:factory"]);  // listed order
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(timingsFile, "utf8"))), ["npm:alpha", "npm:beta"]);
});

test("an unwritable timings path neither breaks the load nor the toast", async () => { /* env pattern; finally: rmSync(timingsFile, { recursive: true, force: true }) */
  mkdirSync(timingsFile, { recursive: true });  // a directory at the file path: read and write both throw
  const { handlers, ctx, notes } = wire(LAZY_SETTINGS);
  ... await handlers.session_start[0](ev, ctx);
  assert.deepEqual(g.__lazyLog, ["beta:factory", "beta:start:startup:true"]);
  assert.equal(notes.at(-1)?.message, "lazy packages loaded: beta");
});
```

- [x] **Step 2: Run the tests to verify they fail**

Run: `npm test`
Expected (recorded 2026-12-04): `tests 42 / pass 38 / fail 4` — tests 1, 2, 4 fail on listed order (`actual: ['beta:factory']`-style or alpha before beta), test 3 on `ENOENT`; test 5 already passes (nothing reads the path yet).

- [x] **Step 3: Implement in `load.ts`**

- `readTimings(agentDir)`: `try { JSON.parse(readFileSync(join(agentDir, "cache", "pi-lazy-packages", "timings.json"), "utf8")) } catch { {} }`; keep only entries whose value is `typeof v === "number" && Number.isFinite(v)`.
- `writeTimings(agentDir, timings)`: `try { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, JSON.stringify(timings)) } catch { /* a read-only home is a valid setup: the next launch just uses the listed order */ }`.
- In `loadLazy`, after the empty-plan return: `const timings = readTimings(getAgentDir())`, `const rank = (p: LazyPackage) => timings[p.source] ?? Number.MAX_SAFE_INTEGER`, `const order = [...plan.load].sort((a, b) => rank(a) - rank(b))`; `names` comes from `order`; the loop iterates `order`.
- Measure per package: `const t0 = performance.now()` before its entries loop, `measured[source] = Math.round(performance.now() - t0)` after it (inside the package iteration, outside the entries loop and its try/catch, so failures are measured too).
- After the `try/finally` that clears the status: `writeTimings(getAgentDir(), measured)`, then the existing toast.
- Imports: `mkdirSync` (since the file moved under `cache/`, 2026-12-04: the directory is created on write), `readFileSync`, `writeFileSync` from `node:fs`, `dirname`, `join` from `node:path`, `getAgentDir` from the SDK, `performance` from the global.

- [x] **Step 4: Run the tests to verify they pass**

Run: `npm run typecheck && npm test`
Expected: `tsc` exit 0; `tests 42`, `pass 42`, `fail 0`.

- [x] **Step 5: Amend the base spec and mark the addendum implemented**

`docs/superpowers/specs/2026-12-03-lazy-packages-design.md`: How-it-works step 1 gains "fastest first by the previous launch's timings (first launch: listed order)"; Known limits gains "the order comes from `~/.pi/agent/cache/pi-lazy-packages/timings.json`; a package that stalls once is demoted for the next launch only". `2026-12-04-fastest-first-design.md`: `Status: implemented 2026-12-04` for the loader part (README part stays open until Task 3).

- [x] **Step 6: Commit**

```bash
git add load.ts test/load.test.ts test/loading.test.ts docs/superpowers
git commit -m "feat: load lazy packages fastest first by the previous launch's timings"
```

---

### Task 2: Review

**Files:** `git diff 6441323..HEAD` is yesterday's; review `git diff main` after Task 1's commit (i.e. the commit above).

- [x] **Step 1: `reviewer` on the Task 1 commit** — Critical/Important findings go back to a `worker` before hand-off.

---

## Review (2026-12-04, fresh-context reviewer)

- `d901150`: APPROVE. Minors, all fixed in `094d33d`: timings for packages outside the current (per-project) list are kept (`{ ...timings, ...measured }`); the shutdown no-write is pinned by an `existsSync` assert (proven to bite by a throwaway mutation); test title corrected.
- `094d33d`: APPROVE. Deferred minors (aemonge's call): the merge test pins keys only, not `npm:gamma`'s value (one `assert.equal`); the shutdown test implies the cut through beta's absence instead of asserting `alpha:factory` explicitly.
- `7d98877` (timings file → `~/.pi/agent/cache/pi-lazy-packages/timings.json`): APPROVE. Deferred minors (aemonge's call): `test/load.test.ts` order coupling — one test's `finally` deletes `cache/`, so later seeded timings depend on an earlier loader run having recreated the dir (a `beforeEach` mkdir decouples); the mkdir-throws branch is untested (a regular file at `<agentDir>/cache` would exercise it; same silent catch as the write).
- Worker deviations from the plan, all approved: the test copy's `settings.json` is blanked (`packages: ["npm:alpha"]` would skip alpha as "also in packages"); the copy's alpha is moved out of `node_modules` and symlinked back (Node refuses to type-strip `.ts` under `node_modules`; it realpaths first); `test/loading.test.ts` is isolated with `PI_CODING_AGENT_DIR = tmp`.
- Follow-up (2026-12-04, aemonge's call): the timings file moves to `<agentDir>/cache/pi-lazy-packages/timings.json` — consistent with pi's own `cache/` dir, out of the agent-dir root; the directory is created on write (`mkdirSync` inside the write's `try`). Every path in this plan follows the move.

---

### Task 3: README rewrite — MOVED to `2026-12-04-lazy-update.md` Task 4, done there (`07718c9`, `d90d227`)

**Files:**

- Modify: `README.md` (rewrite in place; keep `docs/demo.gif` as the only recording)

**Interfaces:** none.

- [x] **Step 1: Rewrite `README.md` in the spec's order** — tagline; before/after table (four rows from the spec's README section, with aemonge's numbers; if the transcript-ui spike was reverted, keep 1.17 s and say so); the single gif; **The Load UI** story; what is safe to lazy + Config (order now: listed order only on the first launch, then fastest first — the "put turn-1 tools first" advice becomes "the list is your first-launch order and tiebreak"); **Updating** as its own section right after Config — `pi update` walks only `settings.packages` (`package-manager.js` `update()`), so lazy packages are invisible to it: `npm update --cwd ~/.pi/agent/npm` covers eager and lazy together, `npm install <name>@latest --cwd ~/.pi/agent/npm` for a major, `pi update` stays for the `git:` themes package; never `pi install` a lazy package — it re-adds the source to `packages`, making it eager again — `npm install <name>@latest --cwd ~/.pi/agent/npm` instead; `pi update --extension <source>` / `--extensions` walk the same list, so an all-lazy config gets "no matching package" / nothing. Example config = aemonge's live all-lazy list (2026-12-04: only the loader in `packages`, every npm package lazy, themes kept in `packages` because the loader skips `git:` sources with a warning and pi updates them there); the safe-to-lazy section is rewritten around it with one caveat: the editor (vim-editor, stardeck) swaps in after the first frame — keep the editor eager if typing into the default editor for half a second bothers you; How it works with fastest-first and the timings file; Known limits (CLI flags, shortcuts, attribution, POSIX, `.ts` loader, first-launch order — and timings are shared across projects, so a project's first launch may follow another project's measurements); Development (`43 tests`) and Verify (add: launch twice, second toast order; `cat ~/.pi/agent/cache/pi-lazy-packages/timings.json`).
Voice: the tagline's voice, louder; every number sourced.

- [x] **Step 2: Verify**

Run: `grep -n '[0-9]\+ ms\|[0-9]\+ s\b' README.md` → every number traces to a measurement in the specs or aemonge's paste; `npm pack --dry-run 2>&1 | grep README.md` → listed.

- [x] **Step 3: Commit**

```bash
git add README.md
git commit -m "docs: README leads with the Load UI and a before/after"
```

- [x] **Step 4: Mark the addendum `implemented`** and commit `docs: fastest-first addendum implemented`.

---

## Hand-off (aemonge)

One validation, after Task 3: `PI_TIMING=1 pi --mode rpc --no-session </dev/null 2>&1 | grep createAgentSessionRuntime`; open pi twice — the second toast lists the cheap packages first; `~/.pi/agent/cache/pi-lazy-packages/timings.json` has one number per package; `npm publish` of `0.1.1` is aemonge's call (the npm page still shows yesterday's README).
