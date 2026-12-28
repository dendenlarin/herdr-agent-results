// Exercise the real event handlers with a small in-memory Herdr host.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { parseFeed, readIds } from "../mods/agent-results/feed.js";
import { collectResults } from "../mods/agent-results/results.js";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const source = read("mods/agent-results/main.js")
  .replace(/^import \{[^}]+\} from "[^"]+";$/gm, "")
  .replace("export default class", "class");
const preview = "https://preview.example.org/cart?p=2#order";
const labels = link => ({ "result.title": "Checkout", "result.link": link, "result.at": "1760000000" });

function setup(options = {}) {
  const ui = {
    receipts: [], panels: ["files", "changes", "my-tools"], changes: [], commands: [], toasts: [], dismissed: [],
    links: [], clipboard: [], nodes: new Map(), timers: new Set(), text: [],
    terms: [{ address: "t5", state: "live", labels: labels(preview) }],
    panes: [{ terminal: "t5", pane: "pane-id", tab: "a" }],
    spaces: [{ active: true, machine: null, tabs: [{ id: "a", active: true }, { id: "b" }] }],
    root: JSON.parse(read("examples/main-results.json")), checking: false,
  };
  function element() {
    const node = new Proxy({}, {
      get: (self, method) => (value, fn) => {
        if (method === "id") ui.nodes.set(value, self);
        if (method === "when" && value) fn(node);
        if (method === "on_click") self.click = value;
        if (method === "child" && typeof value === "string") ui.text.push(value);
        return node;
      },
    });
    return node;
  }
  const bindings = {
    TextView: { markdown(id, text) {
      const item = { id, text };
      ui.markdown = item;
      const view = {
        raw_html(v) { item.html = v; return view; },
        selectable(v) { item.selectable = v; return view; },
        scrollable(v) { item.scrollable = v; return view; },
        on_link_click(fn) { item.open = fn; return view; },
      };
      return view;
    } },
    View: class {}, div: element, svg: element, h_flex: element, v_flex: element,
    collectResults, parseFeed, readIds, appHome: () => "/test",
    watchFolder: () => ui.watch(), readTextFile: () => ui.read(), theme: () => ({}), layout: () => ui.root,
    checking: () => ui.checking, props: () => options,
    terminals: () => ui.terms, panes: () => ui.panes, spaces: () => ui.spaces,
    closeOverlay: id => ui.dismissed.push(id), notify: n => ui.toasts.push(n),
    shared: key => key === "workspace.panels" ? ui.panels : ui.receipts,
    setShared(key, value) { if (key === "workspace.panels") ui.panels = Array.from(value);
      else ui.receipts = Array.from(value); ui.changes.push(key); },
    run: (command, args) => ui.commands.push([command, { ...args }]),
  };
  const Panel = runInNewContext(source + "\nAgentResults", bindings);
  const cx = {
    open_url: link => ui.links.push(link),
    write_to_clipboard: text => ui.clipboard.push(text),
    notify() {}, stop_propagation() {},
    timer: { after(ms, callback) {
      ui.timers.add(callback);
      return { cancel() { ui.timers.delete(callback); } };
    } },
  };
  const panel = new Panel();
  ui.render = () => { ui.text = []; ui.nodes.clear(); panel.render(cx); };
  ui.click = id => { assert.ok(ui.nodes.has(id), id); ui.nodes.get(id).click({}, cx); };
  return Object.assign(ui, { panel, cx });
}

test("the button registers once, preserves other panels and toggles only the results panel", () => {
  const ui = setup({ button: true });
  const side = ui.root.children.find(n => n.id === "work").children
    .find(n => n.id === "work-body").children.find(n => n.id === "sheet").children.find(n => n.id === "panel");
  ui.panel.init();
  ui.panel.init();
  assert.deepEqual(ui.panels, ["files", "changes", "my-tools", "results"]);
  assert.deepEqual(ui.changes, ["workspace.panels"]);
  ui.render();
  assert.deepEqual(ui.text, ["Results"]);
  ui.click("results-toggle");
  assert.deepEqual(ui.commands, [
    ["layout.select", { stack: "panel-body", child: "results" }], ["layout.show", { id: "panel" }],
  ]);
  side.hidden = false;
  side.children[0].active = "results";
  ui.render();
  ui.click("results-toggle");
  assert.deepEqual(ui.commands.at(-1), ["layout.hide", { id: "panel" }]);
});

test("checking, missing panels and invalid shared state leave the user's settings alone", () => {
  const ui = setup({ button: true });
  ui.checking = true;
  ui.panel.init();
  ui.checking = false;
  ui.panels = { other: true };
  ui.panel.init();
  ui.panels = ["files"];
  ui.root = {};
  ui.panel.init();
  ui.render();
  ui.click("results-toggle");
  assert.deepEqual(ui.changes, []);
  assert.deepEqual(ui.commands, [["mod.open", { name: "agent-results" }]]);
});

test("web links only open on request, and copying keeps focus and cancels feedback on close", () => {
  const ui = setup({ overlay: "dialog" });
  ui.panel.init();
  ui.render();
  assert.deepEqual(ui.links, []);
  assert.deepEqual(ui.changes, []);
  ui.click("copy-t5");
  assert.deepEqual(ui.clipboard, [preview]);
  assert.deepEqual(ui.links, []);
  assert.deepEqual(ui.dismissed, []);
  ui.click("target-t5");
  assert.deepEqual(ui.links, [preview]);
  ui.click("copy-t5");
  assert.equal(ui.timers.size, 1);
  ui.click("close");
  assert.deepEqual(ui.dismissed, ["dialog"]);
  ui.panel.close();
  assert.equal(ui.timers.size, 0);
});

test("POSIX and Windows paths only go to the clipboard", () => {
  const ui = setup();
  ui.panel.init();
  for (const path of ["/tmp/My report.md", "C:\\project\\draft.txt"]) {
    ui.terms[0].labels = labels(path);
    ui.render();
    ui.click("title-t5");
    assert.equal(ui.clipboard.at(-1), path);
  }
  assert.deepEqual(ui.links, []);
  assert.deepEqual(ui.commands, []);
});

test("changing the result or tab between render and click cancels the action", () => {
  const ui = setup();
  ui.panel.init();
  ui.render();
  ui.terms[0].labels = labels("https://other.example.org");
  ui.click("target-t5");
  ui.click("copy-t5");
  ui.render();
  ui.spaces[0].tabs.reverse().forEach((tab, i) => { tab.active = i === 0; });
  ui.click("source-t5");
  assert.equal(ui.toasts.length, 3);
  assert.deepEqual([ui.links, ui.clipboard, ui.commands], [[], [], []]);
});

test("the source badge focuses a pane and peeks at its live helper using the full address", () => {
  const ui = setup({ overlay: "dialog" });
  ui.spaces[0].machine = "vps";
  ui.spaces[0].tabs[0].id = "vps/a";
  ui.panes.push({ terminal: "vps/t5", pane: "vps/p5", tab: "vps/a" });
  ui.terms.push({ address: "vps/t5", state: "live", labels: labels(preview) },
    { address: "vps/t7", state: "live", parent: "vps/t5", labels: labels("/srv/notes.txt") });
  ui.panel.init();
  ui.render();
  assert.equal(ui.nodes.has("source-t5"), false);
  ui.click("source-vps/t5");
  ui.click("source-vps/t7");
  ui.click("copy-vps/t7");
  assert.deepEqual(ui.clipboard, ["/srv/notes.txt"]);
  assert.deepEqual(ui.commands, [
    ["pane.focus", { pane: "vps/p5" }], ["terminal.peek", { terminal: "vps/t7" }],
  ]);
  ui.terms.at(-1).state = "finished";
  ui.click("source-vps/t7");
  assert.equal(ui.commands.length, 2);
  assert.equal(ui.toasts.at(-1).title, "Terminal has closed");
});

test("the setup guide explains capture without asking agents to publish", () => {
  const ui = setup();
  ui.panel.init();
  ui.render();
  ui.click("help");
  ui.render();
  assert.ok(ui.text.includes("Automatic replies"));
  assert.equal(ui.nodes.has("instructions"), false);
  ui.click("docs");
  assert.deepEqual(ui.links, ["https://github.com/dendenlarin/herdr-agent-results#automatic-replies"]);
  ui.terms = [];
  ui.render();
  assert.ok(ui.text.includes("No replies in this tab yet"));
  assert.equal(ui.nodes.has("source-t5"), false);
  assert.deepEqual([ui.clipboard, ui.commands, ui.changes], [[], [], []]);
});

const one = "a".repeat(32), two = "b".repeat(32);
const msg = "Review the [preview](" + preview + ").\n\n" + "Details. ".repeat(24) + "\n" +
  "Report: " + String.fromCharCode(96) + "~/checkout.md" + String.fromCharCode(96) + " https://example.com/more";
const feed = JSON.stringify({ version: 1, items: [
  { id: one, created: 42, address: "t5", agent: "codex", text: msg, at: 123456 },
  { id: two, created: 42, address: "t5", agent: "claude", text: "Needs confirmation.", at: 123455 },
] });
function withReplies(options) {
  const ui = setup(options);
  ui.terms = [{ address: "t5", state: "live", created_ms: 42 }];
  ui.panel.init();
  ui.panel.history = parseFeed(feed);
  ui.render();
  return ui;
}

test("Artifacts only shows rows with destinations, mark listed does not read other replies", () => {
  const ui = withReplies();
  assert.ok(ui.text.includes("Needs confirmation."));
  ui.click("filter-Artifacts");
  ui.render();
  assert.equal(ui.text.includes("Needs confirmation."), false);
  ui.click("read");
  ui.render();
  assert.deepEqual(ui.receipts, [one]);
  assert.equal(ui.nodes.has("read"), false);
  ui.click("filter-All");
  ui.render();
  assert.ok(ui.nodes.has("read"));
  ui.click("read");
  assert.deepEqual(ui.receipts, [one, two]);
  assert.deepEqual(ui.links, []);
});

test("open, expand, copy, and source actions use the exact reply and destination", () => {
  const ui = withReplies();
  assert.ok(!ui.nodes.has("target-" + one + "-2"));
  ui.click("expand-" + one);
  ui.render();
  assert.equal(ui.markdown.text, msg);
  assert.equal(ui.markdown.html, false);
  assert.equal(ui.markdown.selectable, true);
  assert.deepEqual(ui.receipts, [one]);
  ui.click("reply-" + one);
  ui.click("target-" + one + "-1");
  ui.click("copy-" + one + "-0");
  assert.deepEqual(ui.clipboard, [msg, "~/checkout.md", preview]);
  assert.deepEqual(ui.links, []);
  ui.click("target-" + one + "-2");
  assert.deepEqual(ui.links, ["https://example.com/more"]);
  ui.click("source-" + two);
  assert.deepEqual(ui.commands, [["pane.focus", { pane: "pane-id" }]]);
  ui.click("expand-" + one);
  ui.render();
  assert.ok(!ui.text.includes("Show less"));
});

test("a stale click cannot mark, copy, focus or open across a tab change", () => {
  const ui = withReplies();
  ui.panes[0].tab = "b";
  for (const action of ["expand-" + one, "reply-" + one, "source-" + one, "target-" + one + "-0", "read"])
    ui.click(action);
  assert.deepEqual([ui.receipts, ui.commands, ui.clipboard, ui.links], [[], [], [], []]);
  assert.equal(ui.toasts.length, 4);
});

test("the button counts only unread automatic replies in this tab", () => {
  const ui = withReplies({ button: true });
  assert.ok(ui.text.includes("2"));
  ui.receipts = [one];
  ui.render();
  assert.ok(ui.text.includes("1"));
  ui.panes[0].tab = "b";
  ui.render();
  assert.deepEqual(ui.text, ["Results"]);
});

test("live folder changes and recovery update the view, closing cancels the subscription", async () => {
  const ui = setup();
  let resolve, canceled = false, task, raw = feed;
  ui.watch = () => {
    const promise = new Promise(done => { resolve = done; });
    promise.cancel = () => { canceled = true; resolve([]); };
    return promise;
  };
  ui.read = () => raw;
  ui.panel.init({}, { spawn: fn => { task = fn(ui.cx); } });
  const flush = () => new Promise(done => setImmediate(done));
  await flush();
  assert.equal(ui.panel.history.length, 2);
  raw = "{";
  resolve(["feed.json"]);
  await flush();
  assert.equal(ui.panel.failed, true);
  assert.equal(ui.panel.history.length, 0);
  raw = feed;
  resolve(["feed.json"]);
  await flush();
  assert.equal(ui.panel.failed, false);
  assert.equal(ui.panel.history.length, 2);
  raw = null;
  resolve(["feed.json"]);
  await flush();
  assert.equal(ui.panel.history.length, 0);
  ui.panel.close();
  await task;
  assert.equal(canceled, true);
  assert.equal(ui.timers.size, 0);
});

test("the palette opens the mod without docking it, and every shipped icon exists", () => {
  const manifest = JSON.parse(read("mods/agent-results/mod.json"));
  assert.equal(manifest.place, "none");
  assert.equal(manifest.palette[0].command, "mod.open");
  assert.equal(manifest.palette[0].args.name, "agent-results");
  for (const [, name] of source.matchAll(/icon\("([a-z]+)"/g))
    assert.ok(read("mods/agent-results/" + name + ".svg").startsWith("<svg"));
});

test("a complete short message can be marked read without expanding identical text", () => {
  const ui = withReplies();
  assert.ok(ui.text.includes("Mark as read"));
  ui.click("expand-" + two);
  ui.render();
  assert.deepEqual(ui.receipts, [two]);
  assert.ok(!ui.nodes.has("expand-" + two));
  assert.ok(ui.text.includes("Needs confirmation."));
});

test("Markdown is selectable, strips image syntax, and routes only vetted clicks", () => {
  const ui = withReplies();
  ui.panel.history[0].message += " ![Image](https://img.example/pic.png) <img src='x'>";
  ui.render();
  ui.click("expand-" + one);
  ui.render();
  assert.ok(!ui.markdown.text.includes("!["));
  assert.equal(ui.markdown.html, false);
  ui.markdown.open("javascript:alert(1)", ui.cx);
  ui.markdown.open("https://img.example/pic.png", ui.cx);
  assert.deepEqual(ui.links, []);
  ui.markdown.open(preview, ui.cx);
  assert.deepEqual(ui.links, [preview]);
  ui.markdown.open("~/checkout.md", ui.cx);
  assert.deepEqual(ui.clipboard, ["~/checkout.md"]);
  ui.panes[0].tab = "b";
  ui.markdown.open(preview, ui.cx);
  assert.deepEqual(ui.links, [preview]);
});
