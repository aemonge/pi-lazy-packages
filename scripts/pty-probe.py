# Measures when the pi TUI first renders.
# Lower is better; compare runs with the same flags.
import os, pty, time, select, signal, fcntl, termios, struct, re, sys
flags = sys.argv[1:]
pid, fd = pty.fork()
if pid == 0:
    os.environ["TERM"] = "xterm-256color"
    os.execvp("pi", ["pi", "--no-session", "--no-skills", "--no-mcp"] + flags)
fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
os.set_blocking(fd, False)
start = time.time(); events = []; sent = False
while time.time() - start < 7:
    r, _, _ = select.select([fd], [], [], 0.05)
    if r:
        try: data = os.read(fd, 65536)
        except OSError: break
        if not data: break
        t = time.time() - start
        txt = re.sub(rb"\x1b\[[0-9;?]*[a-zA-Z]|\x1b\][^\x07]*\x07|\x1b[()][A-Z0-9]|\x1b[=>]", b"", data).decode(errors="replace")
        events.append((t, len(data), txt))
    if not sent and time.time() - start > 0.4:
        os.write(fd, b"abc"); sent = True
for t, n, txt in events:
    if txt.strip(): print(f"{t:5.2f}s {n:5d}B {txt[:150]!r}")
try: os.kill(pid, signal.SIGTERM)
except Exception: pass
