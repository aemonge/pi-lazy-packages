# pi-lazy-packages

Opt-in lazy loading of pi package extensions. The prompt renders first; packages listed in `lazyPackages` load after `session_start`, and the first agent turn waits for them. Nothing is lazy by default.

Status: scaffold — design in `docs/superpowers/specs/2026-12-03-lazy-packages-design.md`, handoff in `PROMPT.md`. No logic yet.

## Dev

    npm install      # devDependencies only
    npm run typecheck
    npm test

## Smoke (loads the extension in pi without the TUI)

    pi --mode rpc --no-session --no-extensions -e "$PWD/index.ts" </dev/null
