# pi-lazy-packages

**Your prompt first. Your packages a second later.**

pi 1.7.0 imports every package extension before the first frame. On a 19-package machine that was
1.8–2.4 s of staring at a blank terminal. With pi-lazy-packages the same machine is ready in **1.17 s** —
the composer is up and waiting while fifteen packages load behind it, and the first turn quietly waits
for them so no tool is ever missing.

![pi-lazy-packages: prompt first, packages a second later](docs/demo.gif)

## Why

Measured on one machine, pi 1.7.0, 19 npm packages: 1.4–1.8 s of startup was extension **module import** —
CPU-bound, not network, not factories (every factory is under 35 ms). Three packages alone cost a second
(pi-transcript-ui 512 ms, pi-lens 299 ms, pi-subagents 200 ms). Nothing in pi lets you render first.

pi-lazy-packages does the one thing pi can't: it moves the heavy imports **after** `session_start`, which
does not block the composer, and gates the first agent turn on the load. You keep typing; the tools arrive
before pi needs them.

## What you get

- **First render back:** runtime-ready 1815–2400 ms → **1174 ms** with fifteen packages lazy.
- **No missing tools:** the first turn waits for the load; `subagent`, `lens_diagnostics` and friends are in the very first request.
- **Everything else intact:** skills, prompts and themes of lazy packages still load natively (through `resources_discover`); their `session_start` initialisation is replayed, so widgets, status lines and LSP warm-up behave exactly as if they had been eager.
- **Opt-in, zero default:** nothing is lazy until you list it. Without `lazyPackages` the extension does no I/O and makes no UI call.
- **Honest guards:** a package in both lists, not installed, or without an extension entry is reported and skipped — never double-loaded, never silent.
- One status line while loading, one toast when done: `lazy packages loaded: pi-lens, pi-subagents, …`

## Install

    pi install npm:pi-lazy-packages

## Config

`~/.pi/agent/settings.json` — two disjoint lists. `packages` stays exactly as pi wants it; move the heavy
ones into `lazyPackages`:

```json
{
  "packages": [
    "npm:pi-vim-editor",
    "npm:pi-color-preview",
    "npm:pi-transcript-ui",
    "npm:pi-lazy-packages"
  ],
  "lazyPackages": [
    "npm:pi-subagents",
    "npm:pi-lens",
    "npm:pi-context-decisions",
    "npm:pi-web-access"
  ]
}
```

- `packages` — imported eagerly by pi, as today. Keep **UI packages** here (editors, widgets, renderers): they must exist at the first frame. Keep the loader **last** in this list.
- `lazyPackages` — the only thing this extension needs. `npm:<name>` sources, loaded from `~/.pi/agent/npm/node_modules/<name>` in listed order; **behaviour and tools** belong here. Put the turn-1 tools first.
- A source in both lists is skipped with the warning `also in packages (remove it there or here)`.
- Lazy packages stay installed because `~/.pi/agent/npm/package.json` still lists them — never `pi remove` them. Update with `npm update <name> --cwd ~/.pi/agent/npm`.

## How it works

1. `session_start`: skipped entries are warned, each package's extension entries are imported in order, and its `session_start` handlers are **replayed** with the loader's own event and ctx (pi snapshots handlers before an emission, so without this the late ones would never fire). Skills, prompts and themes are handed to pi through `resources_discover`, which pi fires right after.
2. `before_agent_start`: waits for the load. A prompt typed while loading simply waits, then runs with every lazy tool in its first request.
3. `session_shutdown`: stops loading and goes silent. Nothing to unload — modules stay, exactly like pi's own `/reload`.

Entry resolution replicates pi's resource loader rule for rule: manifest `pi.extensions`, conventional `extensions/`, `index.ts` over `index.js`, one-level directory listing, `!` exclusions.

## Known limits

- CLI flags of lazy packages (`--no-lens`, …) are unknown at startup (`Unknown option`, exit 1): argv is parsed before `session_start`. Config-file equivalents still work.
- Keyboard shortcuts of lazy packages are inert while the load runs; they are bound right after `session_start` resolves.
- Their tools, commands and errors are attributed to `pi-lazy-packages` in `/tools` and error lines.
- `pi config` and `pi update` do not see lazy packages: keep them installed, update them with npm.
- POSIX paths only. The loader must stay a `.ts` file: pi's jiti rewrites `import()` only in modules it transpiles.

## Development

    npm install      # devDependencies only
    npm run typecheck
    npm test         # 37 tests, node:test, Node >= 22.19 native type stripping

Design, spike results and rulings: `docs/superpowers/specs/2026-12-03-lazy-packages-design.md` and the plan beside it.

## Verify

    npm run typecheck && npm test
    # exit 0, empty stderr:
    pi --mode rpc --no-session --no-extensions -e "$PWD/index.ts" </dev/null
    # must list pi-lazy-packages and none of your lazyPackages entries; createAgentSessionRuntime is the
    # render-time proxy (1174 ms with fifteen packages lazy vs 1815–2400 ms all-eager):
    PI_TIMING=1 pi --mode rpc --no-session </dev/null 2>&1 | grep -A40 'Startup Timings: extensions'

Then open a session: the prompt is on screen first, the footer shows `loading …`, the toast follows, and a
prompt typed before the toast waits and runs with the lazy tools.

Demo recording: `vhs docs/demo.tape` writes `docs/demo.gif`.
