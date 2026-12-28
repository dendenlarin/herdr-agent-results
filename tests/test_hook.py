"""Run in isolated homes. No test reads a transcript or changes the real hooks."""

import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[1] / "mods/agent-results/hook/results.py"
spec = importlib.util.spec_from_file_location("results_hook", SOURCE)
hook = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hook)


def info(address="t1", **changes):
    return dict({"address": address, "created_ms": 1250, "state": "live", "turn": 1,
                 "foreground": {"pid": os.getppid()}, "labels": {"herdr.tab": "tab"}}, **changes)


def event(**changes):
    return dict({"session_id": "never-store-session", "turn_id": "turn-1", "hook_event_name": "Stop",
                 "last_assistant_message": "  Done ✓  ", "transcript_path": "never-store-path",
                 "prompt": "never-store-prompt", "cwd": "never-store-cwd"}, **changes)


class HookTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="agent results 'test ")
        self.addCleanup(temp.cleanup)
        home = Path(temp.name)
        self.home = home
        self.script = home / "app" / "mods/agent-results/hook/results.py"
        self.script.parent.mkdir(parents=True)
        shutil.copyfile(SOURCE, self.script)
        self.data = home / "app/data/agent-results"
        self.feed = self.data / "feed.json"
        self.hc = home / "hc"
        self.hc.write_text("#!/bin/sh\nexit 1\n")
        self.hc.chmod(0o700)
        env = {"HOME": str(home), "HC_TERMINAL_ID": "t1",
               "PATH": str(home) + os.pathsep + os.environ["PATH"],
               "CODEX_HOME": str(home / "user codex"), "CLAUDE_CONFIG_DIR": str(home / "claude")}
        for ctx in (patch.dict(os.environ, env), patch.object(hook, "DATA", self.data),
                    patch.object(hook, "SCRIPT", self.script), contextlib.redirect_stdout(io.StringIO())):
            ctx.__enter__()
            self.addCleanup(ctx.__exit__, None, None, None)

    def capture(self, ev=None, terminal=None, agent="codex"):
        with patch.object(hook, "terminal", return_value=terminal or info()):
            return hook.record(agent, event() if ev is None else ev, str(self.hc))

    def test_only_final_reply_is_saved_and_identifiers_are_opaque(self):
        for agent in hook.AGENTS:
            item = self.capture(agent=agent)
            self.assertEqual(item["text"], "Done ✓")
            self.assertEqual(item["agent"], agent)
            self.assertRegex(item["id"], "^[0-9a-f]{32}$")
            self.assertNotIn("never-store", json.dumps(item))
            self.assertNotIn("turn-1", json.dumps(item))

    def test_ignores_missing_or_non_final_events_before_calling_hc(self):
        with patch.object(hook, "terminal") as get:
            for changes in ({"hook_event_name": "UserPromptSubmit"}, {"hook_event_name": "SubagentStop"},
                            {"hook_event_name": "StopFailure"}, {"last_assistant_message": None},
                            {"last_assistant_message": []}, {"last_assistant_message": "  "},
                            {"session_id": None}, {"agent_id": "nested"}):
                self.assertIsNone(hook.record("codex", event(**changes), "hc"))
            with patch.dict(os.environ, HC_TERMINAL_ID=""):
                self.assertIsNone(hook.record("claude", event(), "hc"))
            get.assert_not_called()

    def test_local_address_and_verified_foreground_are_required(self):
        for address in ("", "host/t1", "t1/../t2", "-h", None):
            self.assertIsNone(hook.terminal("not-a-program", address))
        for fg in ({}, {"pid": 1}, {"pid": "12"}, None):
            self.assertIsNone(self.capture(terminal=info(foreground=fg)))
        with patch.object(hook, "in_foreground", return_value=False):
            self.assertIsNone(self.capture())
        for data in (info("t2"), info(state="finished"), info(created_ms=None)):
            with patch.object(hook.subprocess, "run", return_value=subprocess.CompletedProcess(
                    [], 0, stdout=json.dumps(data).encode())):
                self.assertIsNone(hook.terminal("hc", "t1"))

    def test_parent_anchor_is_exact_and_cycles_stop(self):
        child = info("t1", labels={}, parent="t2")
        with patch.object(hook, "terminal", side_effect=[child, info("t2", labels={}, parent="t3"),
                                                       info("t3", created_ms=5400)]):
            item = hook.record("codex", event(), "hc")
            self.assertEqual(item["owner"], {"address": "t3", "created": 5400})
        with patch.object(hook, "terminal", return_value=info("t2", labels={}, parent="t1")):
            self.assertIsNone(hook.anchor("hc", child))
        self.assertIsNone(hook.anchor("hc", info(parent="t2")))

    def test_retries_do_not_replace_history_or_merge_distinct_turns(self):
        a = self.capture()
        b = self.capture(event(turn_id="turn-2"))
        self.assertNotEqual(a["id"], b["id"])
        self.assertNotEqual(a["id"], self.capture(event(session_id="other"))["id"])
        self.assertNotEqual(a["id"], self.capture(terminal=info(created_ms=1251))["id"])
        ev = event(turn_id=None)
        self.assertNotEqual(self.capture(ev, agent="claude")["id"],
                            self.capture(ev, info(turn=2), agent="claude")["id"])
        for item in (a, b, a):
            hook.append(item)
        self.assertEqual(len(json.loads(self.feed.read_bytes())["items"]), 2)
        self.assertEqual(self.data.stat().st_mode & 0o777, 0o700)
        self.assertEqual(self.feed.stat().st_mode & 0o777, 0o600)
        self.assertFalse(any("never-store" in p.read_text() for p in self.data.iterdir()))

    def test_a_continued_turn_updates_one_row(self):
        hook.append(self.capture())
        hook.append(self.capture(event(last_assistant_message="Final revision")))
        rows = json.loads(self.feed.read_bytes())["items"]
        self.assertEqual([r["text"] for r in rows], ["Final revision"])

    def test_bounded_utf8_history_is_newest_first_and_readable_by_herdr(self):
        self.assertTrue(self.capture(event(last_assistant_message="x" + "🎉" * 15000))["cut"])
        base = self.capture()
        with patch.object(hook, "PER_TERMINAL", 2), patch.object(hook, "TOTAL", 3):
            for i, address in enumerate(["t2", "t1", "t1", "t1", "t3"]):
                hook.append({**base, "address": address, "id": str(i), "at": i})
        self.assertEqual([x["id"] for x in json.loads(self.feed.read_bytes())["items"]], ["4", "3", "2"])
        for i in range(23):
            hook.append({**base, "address": "t" + str(i), "id": "large" + str(i),
                         "at": i + 10, "text": "a" * hook.MAX_TEXT})
        self.assertLessEqual(self.feed.stat().st_size, hook.MAX_FEED)
        self.assertEqual(json.loads(self.feed.read_text())["items"][0]["id"], "large22")
        hook.main(["clear"])
        self.assertFalse(self.feed.exists())

    def test_invalid_store_is_not_overwritten(self):
        self.data.mkdir(parents=True)
        self.feed.write_text('{"version":2}')
        with self.assertRaises(ValueError):
            hook.append(self.capture())
        self.assertEqual(self.feed.read_text(), '{"version":2}')

    def test_malformed_input_and_hc_failure_never_interrupt_an_agent(self):
        for data in (b"{}", b"{", b"[]", b"X" * (hook.MAX_INPUT + 1), json.dumps(event()).encode()):
            result = subprocess.run([sys.executable, "-I", "-B", str(self.script), "capture", "codex",
                                     str(self.hc)], input=data, capture_output=True, check=True)
            self.assertEqual(result.stdout.strip(), b"{}")
            self.assertEqual(result.stderr, b"")
            self.assertFalse(self.feed.exists())

    def test_setup_roundtrip_preserves_config_and_installs_only_stop(self):
        for agent in hook.AGENTS:
            cfg = hook.config_path(agent)
            cfg.parent.mkdir()
            existing = {"other": True, "hooks": {"Stop": [{"hooks": [{"type": "command",
                        "command": "echo hi"}]}], "PostToolUse": []}}
            original = json.dumps(existing)
            cfg.write_text(original)
            hook.configure("connect", agent)
            first = cfg.read_text()
            hook.configure("connect", agent)
            self.assertEqual(cfg.read_text(), first)
            backups = list(cfg.parent.glob("*.bak"))
            self.assertEqual(len(backups), 1)
            self.assertEqual(backups[0].read_text(), original)
            handlers = json.loads(first)["hooks"]["Stop"]
            self.assertEqual(len(handlers), 2)
            command = handlers[1]["hooks"][0]["command"]
            self.assertEqual(shlex.split(command), [sys.executable, "-I", "-B", str(self.script),
                                                     "capture", agent, str(self.hc)])
            hook.configure("disconnect", agent)
            self.assertEqual(json.loads(cfg.read_text()), existing)
            hook.configure("disconnect", agent)
            self.assertEqual(json.loads(cfg.read_text()), existing)

    def test_never_changes_codex_toml_and_preserves_a_shared_handler_group(self):
        path = hook.config_path("codex")
        path.parent.mkdir()
        toml = path.with_name("config.toml")
        toml.write_text('notify = ["my-other-tool"]\n')
        hook.configure("connect", "codex")
        cfg = json.loads(path.read_text())
        self.assertEqual(list(cfg["hooks"]), ["Stop"])
        extra = {"type": "command", "command": "my-tool"}
        cfg["hooks"]["Stop"][0]["hooks"].append(extra)
        path.write_text(json.dumps(cfg))
        hook.configure("disconnect", "codex")
        self.assertEqual(json.loads(path.read_text())["hooks"]["Stop"], [{"hooks": [extra]}])
        self.assertEqual(toml.read_text(), 'notify = ["my-other-tool"]\n')

    def test_invalid_configuration_or_symlink_is_left_alone(self):
        path = hook.config_path("claude")
        path.parent.mkdir()
        for value in ("not json", '{"hooks":{"Stop":1}}', "[]"):
            path.write_text(value)
            with self.assertRaises((ValueError, AttributeError)):
                hook.configure("connect", "claude")
            self.assertEqual(path.read_text(), value)
        other = path.rename(path.with_suffix(".original"))
        path.symlink_to(other)
        with self.assertRaises(ValueError):
            hook.configure("connect", "claude")
        self.assertEqual(other.read_text(), "[]")


if __name__ == "__main__":
    unittest.main()
