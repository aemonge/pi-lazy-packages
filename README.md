# pi-lazy-packages

**Your prompt first. Your packages a second later.**

pi 1.7.0 imports every package extension before the first frame. On a 19-package machine that was 1.4–1.8 s of
a ~2 s startup spent on module import — CPU-bound, not network: pi-lens 627 ms, pi-transcript-ui 405 ms,
pi-subagents 280 ms, every factory under 35 ms. pi-lazy-packages moves those imports behind the prompt. The
composer renders first. The packages load while you type. The first turn waits for them, so no tool is ever
missing.

|  | 19 eager | 15 lazy | Everything lazy |
|---|---|---|---|
| First render (`createAgentSessionRuntime`) | 1815–2400 ms | 1174 ms | **566 ms** |
| A prompt typed while loading | Nothing to type into: the terminal is blank until the render | Waits for the load, then runs with every tool in its first request | Waits for the load, then runs with every tool in its first request |
| Widgets and status lines while loading | Nothing | The loaded ones are live while the rest still load | The cheap ones are live while the heavy ones are still loading; `pi-lens` and `pi-subagents` finish last |
| Packages pi imports eagerly | 19 packages | 5 entries (4 packages + the loader) | 1 entry (the loader) |

One machine (aemonge's), pi 1.7.0: the first two columns on 2026-12-03, the last on 2026-12-04. First render is
the `createAgentSessionRuntime` mark of `PI_TIMING=1`, the render-time proxy. The loader itself costs 4 ms
eagerly (measured by aemonge, `docs/demo.tape`). The last column was measured with the editors and the
footer/deck lazy, a setup "What is safe to lazy" no longer advises, so its 566 ms is not reachable as advised.

![pi-lazy-packages: prompt first, packages a second later](docs/demo.gif)

Recorded 2026-12-03 with fifteen lazy packages, before fastest-first ordering: the prompt first, a prompt typed
while the footer says `loading …`, the toast (since dropped — a clean load is silent now), the gated first turn.

## The Load UI

1. **The prompt is on screen first.** The composer is up. The packages are not.
2. **The footer says `loading <names>…`.** One status line. Nothing else changes.
3. **The cheap packages pop in while the heavy ones finish.** The window title, the timestamps, the ponytail,
   the widgets — each appears the moment its package is loaded. `pi-lens` and `pi-subagents` are the slow
   ones; they come last.
4. **The footer goes back to normal. That is all.** A clean load is silent; only failures speak.
5. **A prompt typed before the footer clears waits, then runs with every tool in its first request.** The first
   agent turn is gated on the load. Fastest-first does not shorten that wait — every package still loads before
   the first turn — it fills the screen in instead of leaving it empty.
6. **The two toasts about updates, in the order they fire.** The one that comes first is
   `updated since last launch: pi-lens 1.2.3 → 1.2.4` — once, at the first start on a new version (the
   `/reload` after `/lazy-update`, or the next launch). It is fired at `session_start`, before the first
   import, so ahead of the load. Only after the load, when the registry's `latest` differs from
   the installed version, does `updates available: pi-lens 1.2.3 → 1.2.4 — /lazy-update` follow.

## Install

    pi install npm:pi-lazy-packages

## What is safe to lazy

Everything but the editor packages, on one machine. The config below is a real list from the machine the
numbers come from (2026-12-27): every npm package lazy but the loader, the editors and the footer/deck.
The loader is listed as `npm:pi-lazy-packages`, the form a reader installs; a checkout can be listed by path
instead. Tools, behaviour, widgets, status lines, skills, prompts and themes all work lazy. Skills, prompts
and themes are handed to pi natively through `resources_discover`, the hook pi fires once the load is done.

The editors and the footer/deck — `pi-autopair`, `pi-vim-editor`, `@aemonge-dev/pi-stardeck` — stay eager:
they replace the editor component after the first frame, right as you start typing, and pi's swap keeps the
text, not the cursor or the mode.

What cannot be lazy: the loader itself (it has to be there to load the rest) and `git:` sources (the loader
skips them with a warning — keep them in `packages`, where `pi update` handles them).

## Config

`~/.pi/agent/settings.json` — two disjoint lists. `packages` is pi's eager list and keeps the loader;
`lazyPackages` is the list this extension loads after the prompt. The two lists, 2026-12-27:

```json
{
  "packages": [
    "git:https://github.com/hasit/pi-community-themes",
    "npm:pi-autopair",
    "npm:pi-vim-editor",
    "npm:@aemonge-dev/pi-stardeck",
    "npm:pi-lazy-packages"
  ],
  "lazyPackages": [
    "npm:pi-color-preview",
    "npm:pi-transcript-ui",
    "npm:graphify-pi",
    "npm:pi-openappa",
    "npm:gentle-engram",
    "npm:@upstash/context7-pi",
    "npm:pi-ramonas-voice",
    "npm:pi-web-access",
    "npm:pi-title",
    "npm:pi-run-timestamps",
    "npm:pi-lens",
    "npm:@sting8k/pi-vcc",
    "npm:@dietrichgebert/ponytail",
    "npm:pi-context-decisions",
    "npm:pi-adaptive-thinking",
    "npm:@tsubus/pi-superpowers",
    "npm:pi-subagents"
  ]
}
```

- `packages` — imported by pi before the first frame. The loader stays here, last (a checkout can be listed by path
  instead). The three editor packages stay here too (see
  What is safe to lazy). The themes package as well: the loader skips `git:` sources with `unsupported source
  (only npm:)`, and `pi update` handles git packages only from `packages`.
- `lazyPackages` — bare `npm:<name>` sources, loaded from `~/.pi/agent/npm/node_modules/<name>`. Order:
  listed order on the first launch; from then on fastest first, by the previous launch's timings (unmeasured
  last, listed order as the tiebreak). The list is your first-launch order and nothing more.
- Guards: a source in both lists → `also in packages (remove it there or here)`; not installed →
  `not installed`; no extension entry → `no extension entry`. Warned and skipped — never double-loaded,
  never silent.
- Never `pi remove` a lazy package: it is installed like any other; only its import is deferred.
- Nothing is lazy until you list it. Without `lazyPackages` the extension does no I/O, makes no UI call and
  no network request.

## Updating

Two lists, two updaters. Both explicit. Nothing is ever installed behind your back.

| List | Updater | What it runs |
|---|---|---|
| `packages` | `pi update` | pi's own update: walks `packages` only — here the loader, the three editor packages and the `git:` themes package |
| `lazyPackages` | `/lazy-update` | pi's own npm call for the lazy list; `/reload` to apply |

- `/lazy-update` runs `npm install <name>@latest … --prefix ~/.pi/agent/npm --legacy-peer-deps --no-audit
  --no-fund` — the call pi makes for `packages`, with the same flags, the same `npmCommand` setting (a
  configured wrapper such as `["bun", "x", "npm"]` is used verbatim) and the same `PI_OFFLINE` rule as pi's
  (the toast is this extension's own wording: `nothing to update (offline mode: PI_OFFLINE)`). It re-reads the
  installed versions and toasts `updated: pi-lens 1.2.3 → 1.2.4, … — /reload to apply`, or `nothing to update`;
  a failing npm is an error toast with the tail of its stderr.
- **Never `pi install` a package that is already lazy.** It installs it, then re-adds the source to
  `packages` — eager again. A new lazy package is `pi install npm:<name>` once, then the entry moved from
  `packages` to `lazyPackages`.
- The shell equivalent, `npm update --cwd ~/.pi/agent/npm`, covers eager and lazy together but stays inside
  the `^` ranges `pi install` wrote; `/lazy-update` crosses majors, like `pi update` does.
- The two toasts: `updates available: … — /lazy-update` after the load (a read-only registry check — it
  installs nothing), and `updated since last launch: …` once, after an update.

## How it works

1. `session_start`: the guards run (skipped entries are warned), then the lazy packages load **fastest
   first** — by the previous launch's timings, unmeasured last, listed order as the tiebreak. For each
   package its extension entries are imported in order and its `session_start` handlers are **replayed**
   with the loader's own event and ctx (pi snapshots handlers before an emission, so the late ones would
   never fire otherwise). Between packages the loader yields one event-loop turn, so what you type keeps
   echoing while it loads. Each package is timed; the timings land in
   `~/.pi/agent/cache/pi-lazy-packages/timings.json` as `{ "ms": 627, "version": "1.2.3" }` per package —
   written once after the load, best effort (a read-only home just keeps the listed order). Last value only,
   no averaging: a package that stalls once is demoted for the next launch only. Skills, prompts and themes
   are handed to pi through `resources_discover`, which pi fires right after.
2. `before_agent_start`: waits for the load. A prompt typed while loading simply waits, then runs with every
   lazy tool in its first request.
3. After the load, never on the gate: `GET https://registry.npmjs.org/<name>/latest` for every package, in
   parallel — `updates available: …` when a version differs from the installed one. Skipped under
   `PI_OFFLINE`; failed lookups are silent; nothing is installed.
4. `session_shutdown`: stops loading and goes silent; no timings are written. Nothing to unload — modules
   stay, exactly like pi's own `/reload`.

Entry resolution replicates pi's resource loader rule for rule: manifest `pi.extensions`, conventional
`extensions/`, `index.ts` over `index.js`, one-level directory listing, `!` exclusions.

## Known limits

- First launch uses the listed order: the timings file is written by that launch; fastest-first starts with
  the second.
- Timings are shared across projects — one file per machine, so a project's first launch may follow another
  project's measurements.
- "updates available" compares version strings: a package installed ahead of the `latest` tag (a `@next`) is
  listed too, and `/lazy-update` installs `@latest` over it.
- A range or pin on a lazy source (`npm:name@range`) is silently ignored: the package loads whatever is
  installed and `/lazy-update` installs `@latest` whatever the source says — list bare `npm:<name>`.
- A bun/pnpm `npmCommand` wrapper receives npm's flags: `--legacy-peer-deps`, `--no-audit`, `--no-fund` go
  to it verbatim; no bun or pnpm argument variants.
- CLI flags of lazy packages (`--no-lens`, …) are unknown at startup (`Unknown option`, exit 1): argv is
  parsed before `session_start`. Config-file equivalents still work.
- Keyboard shortcuts of lazy packages are inert while the load runs; they are bound right after
  `session_start` resolves.
- The load yields between packages, not inside one: each package is still a single synchronous stall, the
  longest being the slowest package in the list (about half a second for `pi-lens`). Nothing can split a
  package from the outside — its factory needs the main thread.
- Their tools, commands and errors are attributed to `pi-lazy-packages` in `/tools` and error lines.
- `pi config` and `pi update` do not see `lazyPackages`: `pi update` walks `packages` only (`/lazy-update`
  is its counterpart); edit the lazy list in `settings.json` yourself.
- POSIX paths only. The loader must stay a `.ts` file: pi's jiti rewrites `import()` only in modules it
  transpiles.

## Development

    npm install      # devDependencies only
    npm run typecheck
    npm test         # 63 tests, node:test, Node >= 22.19 native type stripping

Design, spike results and rulings: `docs/superpowers/specs/2026-12-03-lazy-packages-design.md` and the two
addenda beside it (`fastest-first`, `lazy-update`).

## Verify

    npm run typecheck && npm test
    # exit 0, empty stderr:
    pi --mode rpc --no-session --no-extensions -e "$PWD/index.ts" </dev/null
    # must list pi-lazy-packages and none of your lazyPackages entries; createAgentSessionRuntime is the
    # render-time proxy (566 ms with everything lazy vs 1815–2400 ms all-eager):
    PI_TIMING=1 pi --mode rpc --no-session </dev/null 2>&1 | grep -A40 'Startup Timings: extensions'

Then open a session:

1. The prompt is on screen first, the footer says `loading …`, the cheap packages pop in, the footer goes back
   to normal, no toast, and a prompt typed before the footer clears waits and runs with every tool.
2. Launch twice: the second launch's footer `loading …` line lists the cheap packages first.
3. `cat ~/.pi/agent/cache/pi-lazy-packages/timings.json` — one `{ "ms": …, "version": … }` per package.
4. `/lazy-update` → `updated: <name> <from> → <to> — /reload to apply` (or `nothing to update`) → `/reload`.
5. The first start on the new version — that `/reload`, or the next launch — shows
   `updated since last launch: …` once; the start after that is silent.

Demo recording: `vhs docs/demo.tape` writes `docs/demo.gif`.
