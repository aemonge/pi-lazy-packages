# pi-lazy-packages demo — run from the repo root: vhs docs/demo.tape  (writes docs/demo.gif)
# Tuning: the prompt must be typed while the footer still says "loading …"; adjust the sleeps to your
# machine (startup ≈ 1.2 s, load ≈ 1.3 s for fifteen packages).
Output docs/demo.gif

Set FontSize 14
Set Width 1200
Set Height 650
Set TypingSpeed 35ms
Set Theme "Dracula"

Hide
Type "cd ~/projects/pi-lazy-packages"
Enter
Show

# 1. The package is installed like any other.
Type "pi list | grep -A1 lazy-packages"
Enter
Sleep 1500ms

# 2. The render-time proxy: the loader costs 4 ms eagerly, nothing lazy is in the eager list.
Type "PI_TIMING=1 pi --mode rpc --no-session </dev/null 2>&1 | grep -E 'lazy-packages/index|createAgentSessionRuntime'"
Enter
Sleep 2500ms

# 3. The real thing: prompt first, type while loading, toast, gated first turn.
Type "clear && pi"
Enter
Sleep 900ms
Set TypingSpeed 12ms
Type "call the subagent tool with agent=scout, task='Reply with OK', async=false, then reply DONE"
Enter
Set TypingSpeed 35ms
Sleep 3000ms
Sleep 25s
