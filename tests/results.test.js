import assert from "node:assert/strict";
import test from "node:test";
import { collectResults } from "../mods/agent-results/results.js";

const url = "https://example.org/report%20one?q=ok#summary";
const labels = (link = url, title = "Report", at) =>
  ({ "result.title": title, "result.link": link, "result.at": at });
const terminal = (address, fields) => ({ address, labels: labels(), ...fields });
const pane = (terminal, tab = "a", name = null) => ({ terminal, tab, name });

function snapshot(terminals = [terminal("t1")], panes = [pane("t1")]) {
  const tabs = [{ id: "a", active: true }, { id: "b", active: false }];
  return { terminals, panes, spaces: [{ active: true, machine: null, tabs }] };
}

const publish = labels => collectResults(snapshot([{ address: "t1", labels }]));
const addresses = input => collectResults(input).map(row => row.address);

test("returns only public fields and preserves Unicode without changing the snapshot", () => {
  const title = "Résumé 東京 👩‍💻";
  const input = snapshot([
    terminal("t1", { labels: labels(url, title, "1760000000"), name: "worker" }),
  ], [pane("t1", "a", "Release")]);
  const before = structuredClone(input);
  assert.deepEqual(collectResults(input), [
    { address: "t1", name: "Release", title, link: url, kind: "url", at: 1760000000 },
  ]);
  assert.deepEqual(input, before);
});

test("accepts absolute HTTP(S) URLs without a global URL constructor", () => {
  const original = globalThis.URL;
  try {
    globalThis.URL = undefined;
    for (const link of [
      url, "http://localhost:3000", "http://127.0.0.1:8080/a", "https://docs/path/@user",
      "HTTPS://example-site.org:443?view=1", "https://[::1]:8443/", "http://[2001:db8::1]/",
      "https://example.org/資料", "https://example.org/#next", "http://dev.local:65535",
    ]) {
      const [row] = publish(labels(link));
      assert.equal(row?.kind, "url", link);
      assert.equal(row.link, link);
    }
  } finally {
    globalThis.URL = original;
  }
});

test("preserves absolute POSIX, home and Windows paths for copying", () => {
  for (const link of [
    "/tmp/report 1.md", "~/Downloads/資料.pdf", "C:\\My Files\\notes.txt",
    "d:/work/report.md", "\\\\server\\share\\report 1.md",
  ]) {
    const [row] = publish(labels(link));
    assert.equal(row?.kind, "path", link);
    assert.equal(row.link, link);
  }
});

test("requires two explicit nonempty, single-line string labels", () => {
  for (const value of [
    null, {}, { "result.link": url }, { "result.title": "Title" },
    { title: "Report", link: url }, labels(null), labels(42), labels({}), labels(""),
    labels(url, 42), labels(url, ["Title"]), labels(url, "   "), labels(url, "\nReport"),
  ]) assert.deepEqual(publish(value), []);
  const input = snapshot([{ address: "t1", title: url, cwd: "/tmp", report: labels() }]);
  assert.deepEqual(collectResults(input), []);
});

test("rejects controls and bidi overrides in titles, URLs and paths before trimming", () => {
  for (const char of ["\n", "\r", "\t", "\0", "\x1b", "\x7f", "\x85", "\u061c", "\u200e",
    "\u2028", "\u2029", "\u202e", "\u2066", "\u2069", "\ufeff", "\ud800"]) {
    assert.deepEqual(publish(labels(url, "Report" + char)), []);
    assert.deepEqual(publish(labels("https://example.org/a" + char + "b")), []);
    assert.deepEqual(publish(labels("/tmp/a" + char + "b")), []);
  }
});

test("rejects ambiguous hosts, credentials, malformed ports and disguised URL input", () => {
  for (const link of [
    "http:", "http:/x", "https://", "https:///path", "https://?q", "http://:80",
    "http://user:pass@example.org", "https://@host", "https://user%40host", "http://a\\@b",
    "http://a\\path", "https://example.org/a b", "https://exa mple.org", " https://a",
    "http://a:", "http://a:-1", "http://a:0", "http://a:abc", "http://a:65536",
    "https://.org", "https://a..b", "https://-bad.com", "https://bad-.com", "https://a_b",
    "http://256.1.1.1", "http://127.1", "http://0177.0.0.1", "http://0x7f000001",
    "http://[::1", "http://[1:2]", "http://[::1::]", "https://example.org/%zz",
    "http://host/%0a", "http://host/%5c", "https://host/%E2%80%AEfile", "http://host/<tag>",
  ]) assert.deepEqual(publish(labels(link)), [], link);
});

test("rejects other schemes, network references, relative paths and commands", () => {
  for (const link of [
    "javascript:alert(1)", "data:text/html,hi", "ftp://example.org", "file:///tmp/a",
    "mailto:a@b", "localhost:3000", "example.org", "//example.org/x", "/\\example.org",
    "open https://example.org", "./report", "../report", "~", "~user/file", "~//host",
    "C:report", "C://host", "\\report", "\\\\?\\C:\\device", "C:\\a|cmd", "/tmp/file ",
  ]) assert.deepEqual(publish(labels(link)), [], link);
});

test("uses the nearest pane and never borrows the ancestor's name", () => {
  const input = snapshot([
    terminal("t4", { parent: "t3", state: "finished", program: { name: "Codex" } }),
    { address: "t3", parent: "t2" },
    terminal("t2", { parent: "t1", name: "worker" }),
    terminal("t1"), terminal("t5", { parent: "t1" }),
    terminal("t6", { parent: "t2", name: "author", program: { name: "Other" } }),
    terminal("t7", { parent: "t2", program: "Helper" }),
    terminal("t8", { parent: "t2" }),
  ], [pane("t1", "b"), pane("t2", "a", "Main")]);
  assert.deepEqual(collectResults(input).map(row => [row.address, row.name]), [
    ["t4", "Codex"], ["t2", "Main"], ["t6", "author"], ["t7", "Helper"], ["t8", "t8"],
  ]);
  input.spaces[0].tabs[0].active = false;
  input.spaces[0].tabs[1].active = true;
  assert.deepEqual(addresses(input), ["t1", "t5"]);
});

test("keeps local and remote addresses distinct even across space switches", () => {
  const input = snapshot([
    terminal("t1"), terminal("vps/t1"), terminal("other/t1"),
    terminal("vps/t2", { parent: "vps/t1" }), terminal("vps/t3", { parent: "t1" }),
    terminal("t2", { parent: "vps/t1" }), terminal("other/t2", { parent: "vps/t1" }),
  ], [pane("t1"), pane("vps/t1", "vps/a"), pane("other/t1", "vps/a")]);
  input.spaces.push({ active: false, machine: "vps", tabs: [{ id: "vps/a", active: true }] });
  assert.deepEqual(addresses(input), ["t1"]);
  input.spaces[0].active = false;
  input.spaces[1].active = true;
  assert.deepEqual(addresses(input), ["vps/t1", "vps/t2"]);
  delete input.spaces[1].machine;
  assert.deepEqual(addresses(input), ["vps/t1", "vps/t2"]);
  input.spaces[1].machine = "other";
  assert.deepEqual(addresses(input), []);
});

test("resolves long chains iteratively even when only the ancestor's pane remains", () => {
  const chain = Array.from({ length: 10000 }, (_, i) => ({
    address: "t" + (i + 2), parent: "t" + (i + 1),
  }));
  chain.push(terminal("t10002", { parent: "t10001", state: "finished" }));
  assert.deepEqual(addresses(snapshot(chain)), ["t10002"]);
});

test("hides unattached, cyclic and ambiguously owned terminals", () => {
  const input = snapshot([
    terminal("t1", { cwd: "/same", title: "same" }),
    terminal("t2", { cwd: "/same", title: "same", labels: { ...labels(), "herdr.tab": "a" } }),
    terminal("t3", { parent: "t4" }), terminal("t4", { parent: "t3" }),
    terminal("t5", { parent: "t5" }), terminal("t6", { parent: "missing" }),
    terminal("t7", { parent: "t1" }), terminal("t8", { parent: "t7" }),
    terminal("t9", { parent: "t1" }), terminal("t9", { parent: "t7" }),
  ], [pane("t1"), pane(null), pane("t7"), pane("t7", "b")]);
  assert.deepEqual(addresses(input), ["t1"]);
  input.panes.reverse();
  assert.deepEqual(addresses(input), ["t1"]);
});

test("keeps the newest result per address and preserves input order on ties", () => {
  const row = (address, title, at) => terminal(address, { labels: labels(url, title, at) });
  const input = snapshot([
    row("t1", "Old", "7"), row("t2", "Second", "10"), row("t3", "Third", "10"),
    row("t1", "New", "11.5"), row("t1", "Duplicate", "11.5"), terminal("t4"),
  ], [pane("t4"), pane("t3"), pane("t1"), pane("t2"), pane("t2")]);
  assert.deepEqual(collectResults(input).map(row => [row.title, row.at]), [
    ["New", 11.5], ["Second", 10], ["Third", 10], ["Report", 0],
  ]);
  input.terminals = [row("t1", "Old", "7"), row("t2", "First", "10"), row("t1", "New", "10")];
  assert.deepEqual(addresses(input), ["t2", "t1"]);
  for (const at of ["", "12s", "0x10", "1e2", "Infinity", "-1", "9".repeat(400), null, 123]) {
    assert.equal(publish(labels(url, "Report", at))[0].at, 0);
  }
});

test("reflects label replacement, clearing and removal without stale results", () => {
  const input = snapshot();
  assert.equal(collectResults(input)[0].link, url);
  input.terminals[0].labels = labels("/tmp/new", "New", "2");
  assert.deepEqual(collectResults(input), [
    { address: "t1", name: "t1", title: "New", link: "/tmp/new", kind: "path", at: 2 },
  ]);
  input.terminals[0].labels["result.link"] = "";
  assert.deepEqual(collectResults(input), []);
  input.terminals[0].labels = labels();
  input.terminals.length = 0;
  assert.deepEqual(collectResults(input), []);
});

test("returns nothing for absent data or ambiguous active spaces and tabs", () => {
  const { spaces, terminals, panes } = snapshot();
  for (const input of [
    undefined, null, {}, { terminals, spaces }, { terminals, panes }, { spaces, panes },
    { terminals, panes, spaces: [null, { active: true }] },
    { terminals, panes, spaces: [spaces[0], spaces[0]] },
    { terminals, panes, spaces: [{ active: true, tabs: [{ id: "a", active: true }, { id: "b", active: true }] }] },
    { terminals, panes, spaces: [...spaces, { active: false, tabs: [{ id: "a" }] }] },
    { spaces, terminals: [null, {}, { labels: labels() }], panes: [null, pane(null)] },
  ]) assert.deepEqual(collectResults(input), []);
});
