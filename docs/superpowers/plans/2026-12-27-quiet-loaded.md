Status: implemented 2026-12-27

# Quiet on success Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A clean lazy load shows no toast; the footer `loading …` line is the only progress signal, and every failure stays loud.

**Architecture:** One deletion in `load.ts` (the final `notify` and its comment). No new code, no timer, no
widget. The tests that pinned the toast pin its absence instead; README's Load UI story and Verify follow.

**Tech Stack:** TypeScript, Node native type stripping, `node:test`; no new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-27-quiet-loaded-design.md` (addendum; supersedes the loaded
notification of `2026-12-03-lazy-packages.md`, Task 6).

## Global Constraints

- ponytail: minimal diff; no setting, no option, no abstraction; no new dependencies.
- `names` stays in `loadLazy` (the footer line uses it); `writeTimings` still runs before the return;
  `finally` still clears the status.
- Unchanged and still loud: skip warnings, error toasts (import, factory, replayed handler),
  `updated since last launch`, `updates available … — /lazy-update`.
- No spinner (streaming-only in pi; the spec's non-goal).

## Review Focus

- Import failure, factory throw, replayed-handler throw, no default export → exactly one notification
  each, the error (Task 1, Step 4: `assert.equal(notes.length, 1)`).
- Clean load → zero notifications (Task 1, Steps 1-3: "a clean load is silent").
- Ctrl+C / shutdown mid-load → no status, no notification (existing "shutdown mid-load stops silently";
  unchanged).
- Unwritable timings path → the load completes, no notification (Task 1, Step 4: the renamed test).
- `/reload` typed while the footer says `loading …` → `finally` clears the footer, no toast (live check,
  Hand-off).

---

### Task 1: Drop the loaded toast

**Files:**

- Modify: `load.ts:65-66`
- Modify: `test/loading.test.ts` (lines 114-172), `test/load.test.ts` (lines 92-108, 161-178, 336-350)
- Modify: `README.md` (lines 26, 35-42, 205-207)
- Modify: `docs/superpowers/specs/2026-12-27-quiet-loaded-design.md:1`, this file's line 1

**Interfaces:** none — `loadLazy`'s signature and return do not change.

- [x] **Step 1: Write the failing test** — in `test/loading.test.ts`, replace
  `test("loaded notification after the last entry", …)` (line 127) with:

```ts
test("a clean load is silent: no notification", async () => {
  // same setup as the order test above (two planned packages, no skips)
  assert.deepEqual(notes, []);
});
```

- [x] **Step 2: Run it to make sure it fails**

Run: `node --test --test-name-pattern='clean load is silent' test/loading.test.ts`
Expected: FAIL — `notes` holds the `lazy packages loaded` info toast.

- [x] **Step 3: Delete `load.ts:65-66`** — the comment `// Info, and only once something was planned…`
  and the `notify(\`lazy packages loaded: …\`, "info")` line. Nothing else.

- [x] **Step 4: Update the tests that pinned the toast**

- `test/loading.test.ts`: in "import failure is reported and loading continues" (line 124), "factory
  throw is reported and loading continues" (147), "replayed handler throw is reported, not fatal" (160)
  and "no default export" (171), replace the `notes[1]` deepEqual with `assert.equal(notes.length, 1)`
  — the error toast stays `notes[0]`.
- `test/load.test.ts`: "end to end against the fixture agent dir" — drop the
  `{ message: "lazy packages loaded: beta", type: "info" }` element from the expected notes;
  "loads fastest first by the previous launch's timings" — delete line 172 (the order is already proven
  by `factories()`); rename "an unwritable timings path neither breaks the load nor the toast" → "an
  unwritable timings path neither breaks the load nor makes noise", and replace line 347 with the load's
  completion (`factories()` lists the planned packages) plus `assert.deepEqual(notes, [])`.

- [x] **Step 5: Run everything**

Run: `npm run typecheck && npm test`
Expected: exit 0, 63 tests pass (one test replaced, none added).

- [x] **Step 6: README**, in its own voice (the gif still shows the toast — stay truthful about it)

- Line 26 caption: keep describing the recording and say the toast is since gone (a clean load is
  silent now).
- The Load UI, step 4 → "**The footer goes back to normal. That is all.** A clean load is silent; only
  failures speak."
- Step 5: "A prompt typed before the toast waits" → "before the footer clears waits".
- Step 6: "so ahead of `lazy packages loaded`" → "so ahead of the load".
- Verify 1: "the toast follows" → "the footer goes back to normal, no toast"; Verify 2: "the second
  launch's toast lists" → "the second launch's footer `loading …` line lists".

- [x] **Step 7: Commit**

```bash
git add load.ts test/loading.test.ts test/load.test.ts README.md
git commit -m "feat: a clean load is silent — drop the loaded toast"
```

- [x] **Step 8: Mark the addendum and this plan `implemented 2026-12-27`** and commit
  `docs: quiet-loaded addendum implemented`.

---

## Hand-off (aemonge)

One validation: launch pi — footer `loading …`, then back to normal, no toast on a clean launch; a
broken lazy entry still toasts its error; `/reload` typed while the footer says `loading …` clears the
footer with no toast. Re-recording `docs/demo.gif` (`vhs docs/demo.tape`) is aemonge's call.
