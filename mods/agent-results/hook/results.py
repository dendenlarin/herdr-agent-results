"""Local Stop handler for Agent Results. Standard library only, macOS and Linux."""

import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager

SCRIPT = Path(__file__).resolve()
DATA = SCRIPT.parents[3] / "data" / "agent-results"
FEED = "feed.json"
AGENTS = ("codex", "claude")
MAX_INPUT = 2 * 1024 * 1024
MAX_TEXT = 48 * 1024
MAX_FEED = 900 * 1024  # Herdr readTextFile caps reads at 1 MiB.
PER_TERMINAL = 10
TOTAL = 100


def encoded(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()


@contextmanager
def locked():
    DATA.mkdir(mode=0o700, parents=True, exist_ok=True)
    if DATA.is_symlink() or DATA.stat().st_uid != os.getuid():
        raise ValueError("Invalid Agent Results data directory")
    if DATA.stat().st_mode & 0o077:
        DATA.chmod(0o700)
    fd = os.open(DATA / ".lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "wb") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def replace(path, data, expected=None):
    """Replace atomically. Use a private file even when the caller's umask is loose."""
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        name = tmp.name
        try:
            tmp.write(data)
            tmp.flush()
            if path.is_symlink() or (expected is not None and path.read_bytes() != expected):
                raise ValueError("File changed during update")
            os.replace(name, path)
        finally:
            Path(name).unlink(missing_ok=True)


def terminal(hc, address):
    if not isinstance(address, str) or not re.fullmatch(r"t[a-z0-9]{1,24}", address):
        return None
    proc = subprocess.run([hc, "get", address, "--json"], stdin=subprocess.DEVNULL,
                          capture_output=True, timeout=1, check=True)
    info = json.loads(proc.stdout)
    if (info.get("address") == address and info.get("state") == "live"
            and isinstance(info.get("created_ms"), int) and info["created_ms"] > 0):
        return info
    return None


def in_foreground(pid):
    """A shared server may have inherited another terminal's HC_TERMINAL_ID."""
    if type(pid) is not int or pid <= 1:
        return False
    current = os.getppid()
    for _ in range(10):
        if current == pid:
            return True
        if current <= 1:
            return False
        current = int(subprocess.check_output(
            ["/bin/ps", "-p", str(current), "-o", "ppid="],
            stderr=subprocess.DEVNULL, timeout=0.25))
    return False


def anchor(hc, info):
    # A short-lived helper can disappear between Stop and the next UI frame.
    # Remember only its nearest adopted parent, never a folder or a guessed tab.
    seen = {info["address"]}
    for _ in range(5):
        labels = info.get("labels") or {}
        if labels.get("herdr.tab") or labels.get("herdr.space"):
            if len(seen) > 1:
                return {"address": info["address"], "created": info["created_ms"]}
            break
        parent = info.get("parent")
        if not parent or parent in seen:
            break
        info = terminal(hc, parent)
        if not info:
            break
        seen.add(parent)
    return None


def record(agent, event, hc):
    address = os.environ.get("HC_TERMINAL_ID")
    if not address or event.get("hook_event_name") != "Stop" or event.get("agent_id"):
        return None
    text = event.get("last_assistant_message")
    session = event.get("session_id")
    if not isinstance(text, str) or not text.strip() or not isinstance(session, str) or not session:
        return None

    info = terminal(hc, address)
    if not info or not in_foreground((info.get("foreground") or {}).get("pid")):
        return None
    text = text.strip()
    turn = event.get("turn_id") or [info.get("turn"), text]
    identity = [agent, address, info["created_ms"], session, turn]
    key = hashlib.sha256(encoded(identity)).hexdigest()[:32]
    raw = text.encode()
    result = {
        "id": key, "address": address, "created": info["created_ms"],
        "agent": agent, "at": time.time_ns() // 1_000_000,
        "text": raw[:MAX_TEXT].decode("utf-8", "ignore"),
    }
    if len(raw) > MAX_TEXT:
        result["cut"] = True
    if isinstance(info.get("name"), str) and info["name"]:
        result["name"] = info["name"][:80]
    owner = anchor(hc, info)
    if owner:
        result["owner"] = owner
    return result


def append(item):
    with locked():
        path = DATA / FEED
        previous = []
        if path.is_symlink():
            raise ValueError("Invalid feed file")
        if path.exists():
            if path.stat().st_size > MAX_FEED:
                raise ValueError("Feed too large")
            feed = json.loads(path.read_bytes())
            if feed.get("version") != 1 or not isinstance(feed.get("items"), list):
                raise ValueError("Unsupported feed")
            previous = feed["items"]
        for old in previous:
            if old["id"] == item["id"] and old["text"] == item["text"]:
                return
        # A second Stop can follow another hook continuing the same turn.
        previous = [row for row in previous if row["id"] != item["id"]]
        kept = []
        counts = {}
        size = len(encoded({"version": 1, "items": []}))
        for row in sorted([item, *previous], key=lambda r: r["at"], reverse=True):
            source = (row["address"], row["created"])
            if counts.get(source, 0) >= PER_TERMINAL:
                continue
            size += len(encoded(row)) + 1
            if len(kept) >= TOTAL or size > MAX_FEED:
                break
            kept.append(row)
            counts[source] = counts.get(source, 0) + 1
        replace(path, encoded({"version": 1, "items": kept}))


def capture(agent, hc):
    try:
        if os.environ.get("HC_TERMINAL_ID"):
            raw = sys.stdin.buffer.read(MAX_INPUT + 1)
            if len(raw) <= MAX_INPUT:
                item = record(agent, json.loads(raw), hc)
                if item:
                    append(item)
    except Exception:
        # Never leak hook input, request a continuation or hold up an answer.
        pass
    print("{}")


def config_path(agent):
    if agent == "codex":
        return Path(os.getenv("CODEX_HOME") or Path.home() / ".codex") / "hooks.json"
    return Path(os.getenv("CLAUDE_CONFIG_DIR") or Path.home() / ".claude") / "settings.json"


def ours(handler, agent):
    if (not isinstance(handler, dict) or handler.get("type") != "command"
            or not isinstance(handler.get("command"), str)):
        return False
    try:
        args = shlex.split(handler["command"])
    except (KeyError, ValueError, TypeError):
        return False
    return len(args) == 7 and args[1:6] == ["-I", "-B", str(SCRIPT), "capture", agent]


def definition(agent):
    hc = shutil.which("hc")
    if not hc:
        raise ValueError("Install herdr-core (hc) first")
    command = shlex.join([sys.executable, "-I", "-B", str(SCRIPT), "capture", agent,
                          os.path.abspath(hc)])
    return {"type": "command", "command": command, "timeout": 4}


def configure(action, agent):
    path = config_path(agent)
    if not path.is_absolute() or path.is_symlink():
        raise ValueError("Expected an absolute, non-symlink configuration file")
    with locked():
        before = path.read_bytes() if path.exists() else None
        cfg = json.loads(before) if before is not None else {}
        hooks = cfg.get("hooks", {})
        groups = hooks.get("Stop", [])
        if not isinstance(groups, list):
            raise ValueError("Expected a list in hooks.Stop")
        kept, matches = [], []
        for group in groups:
            handlers = group["hooks"]
            if not isinstance(handlers, list):
                raise ValueError("Invalid Stop group")
            others = [h for h in handlers if not ours(h, agent)]
            if len(others) == len(handlers):
                kept.append(group)
            else:
                matches.extend(h for h in handlers if ours(h, agent))
                if others:
                    kept.append({**group, "hooks": others})
        print(f"{agent}: {path}")
        if action == "status":
            print("Configured" if matches else "Not configured")
            return
        if action == "connect":
            handler = definition(agent)
            if matches == [handler]:
                print("Already configured")
                return
            kept.append({"hooks": [handler]})
        elif not matches:
            print("Already disconnected")
            return
        if kept:
            hooks["Stop"] = kept
        else:
            hooks.pop("Stop", None)
        if hooks:
            cfg["hooks"] = hooks
        else:
            cfg.pop("hooks", None)
        data = (json.dumps(cfg, indent=2, ensure_ascii=False) + "\n").encode()
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if before is not None:
            backup = path.with_name(f"{path.name}.agent-results-{time.time_ns()}.bak")
            replace(backup, before)
            print(f"Backup: {backup}")
        elif path.exists():
            raise ValueError("Configuration appeared during setup")
        replace(path, data, before)
        print("Configured" if action == "connect" else "Disconnected")
        if action == "connect" and agent == "codex":
            print("Review and trust the Agent Results Stop hook in Codex /hooks.")


def main(args):
    if len(args) == 3 and args[0] == "capture" and args[1] in AGENTS:
        capture(args[1], args[2])
    elif len(args) == 2 and args[0] in ("connect", "disconnect", "status") and args[1] in AGENTS:
        configure(*args)
    elif args == ["clear"]:
        with locked():
            (DATA / FEED).unlink(missing_ok=True)
        print("Local answer history cleared.")
    else:
        sys.exit("Usage: results.py {connect|disconnect|status} {codex|claude} or results.py clear")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (OSError, ValueError, AttributeError, KeyError, TypeError) as error:
        sys.exit(f"Agent Results: {error}")
