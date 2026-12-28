import test from "node:test";
import assert from "node:assert/strict";
import { parseFeed, readIds } from "../mods/agent-results/feed.js";
import { collectResults } from "../mods/agent-results/results.js";

const payload = (options = {}) => ({
  agent: "codex", id: "a".repeat(32), address: "t5", created: 20, at: 123000,
  text: "Done. [Preview](https://preview.example.org)", ...options,
});
const parse = (...items) => parseFeed(JSON.stringify({ version: 1, items }));
function snapshot() {
  return {
    spaces: [{ active: true, machine: null, tabs: [{ id: "a", active: true }, { id: "b" }] }],
    panes: [{ terminal: "t5", name: "Frontend", tab: "a" }, { terminal: "t2", tab: "b" }],
    terminals: [{ address: "t5", created_ms: 20 }, { address: "t2", created_ms: 10 }],
  };
}

test("parse only valid local final replies, avoiding duplicate or oversized rows", () => {
  for (const data of [{}, { version: 2, items: [] }, { version: 1, items: "wrong" }])
    assert.throws(() => parseFeed(JSON.stringify(data)));
  assert.throws(() => parseFeed("no"));
  assert.deepEqual(parseFeed(null), []);
  for (const change of [{ agent: "unknown" }, { text: [] }, { text: "\t" }, { address: "vps/t5" },
    { address: "t5/../x" }, { text: "x".repeat(49153) }, { id: "bad" }, { created: 0 }, { at: "0" }]) {
    assert.deepEqual(parse(null, payload(change)), []);
  }
  const [item, extra] = parse(payload(), payload(), null);
  assert.equal(extra, undefined);
  assert.equal(item.summary, "Done. Preview");
  assert.equal(item.message, payload().text);
  assert.deepEqual(item.artifacts, [{ link: "https://preview.example.org", kind: "url" }]);
});

test("invisible characters and a cut-off URL cannot turn into new destinations", () => {
  const [item] = parse(payload({ text: "See https://bad.example/x\u202eabc\r\n🪐" }));
  assert.deepEqual(item.artifacts, []);
  assert.equal(item.message, "See https://bad.example/x�abc\n🪐");
  const [cut] = parse(payload({ text: "/tmp/test.md\nhttps://incomplete.example", cut: true }));
  assert.deepEqual(cut.artifacts, [{ link: "/tmp/test.md", kind: "path" }]);
  assert.equal(cut.cut, true);
});

test("newest first including manual labels, two turns and text-only answers", () => {
  const view = snapshot();
  view.terminals[0].labels = { "result.title": "Release", "result.link": "/tmp/log", "result.at": "122" };
  const history = parse(payload(), payload({ id: "b".repeat(32), at: 121000, text: "Please confirm." }));
  const rows = collectResults(view, history);
  assert.deepEqual(rows.map(x => x.at), [123, 122, 121]);
  assert.equal(rows[0].name, "Frontend");
  assert.equal(rows[1].link, "/tmp/log");
  assert.deepEqual(rows[2].artifacts, []);
  assert.equal(rows[2].message, "Please confirm.");
});

test("separates local and remote addresses, tab switches, duplicated and reused IDs", () => {
  const history = parse(payload());
  for (const mutate of [
    v => { v.panes[0].tab = "b"; },
    v => { v.terminals[0].created_ms++; },
    v => { v.terminals.push(v.terminals[0]); },
    v => { v.panes.push({ terminal: "t5", tab: "b" }); },
    v => { v.spaces[0].machine = "vps"; v.panes[0].terminal = "vps/t5"; v.terminals[0].address = "vps/t5"; },
  ]) {
    const view = snapshot();
    mutate(view);
    assert.deepEqual(collectResults(view, history), []);
  }
});

test("retains a removed helper only under its exact parent, never a conflicting live terminal", () => {
  const view = snapshot();
  const history = parse(payload({ address: "t7", created: 77, owner: { address: "t5", created: 20 },
    name: "review", agent: "claude" }));
  const child = { address: "t7", created_ms: 77, parent: "t5" };
  const rows = () => collectResults(view, history);
  assert.equal(rows()[0].closed, true);
  assert.equal(rows()[0].name, "review");
  view.terminals.push(child);
  assert.equal(rows()[0].closed, false);
  child.parent = "t2";
  assert.deepEqual(rows(), []);
  child.parent = "t5";
  child.created_ms++;
  assert.deepEqual(rows(), []);
  view.terminals.pop();
  view.terminals[0].created_ms++;
  assert.deepEqual(rows(), []);
});

test("unread receipts accept only opaque IDs", () => {
  for (const data of [null, 44, "text", ["private message", null, []], {}])
    assert.equal(readIds(data).size, 0);
  assert.deepEqual([...readIds([payload().id, payload().id, "bad"])], [payload().id]);
});

test("a useful opening paragraph stands on its own without half a list item", () => {
  const opening = "The checkout summary now stays in view on small screens.";
  const [item] = parse(payload({ text: opening + "\n\n- One more line\n- Another" }));
  assert.equal(item.summary, opening);
  assert.match(item.message, /Another/);
});
