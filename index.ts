import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/**
 * Scaffold only — no lazy-loading logic yet.
 * Design: docs/superpowers/specs/2026-12-03-lazy-packages-design.md
 */
export default function (pi: ExtensionAPI): void {
  pi.on("session_start", () => {
    // placeholder: design step 2 ("How it works") goes here
  });
}
