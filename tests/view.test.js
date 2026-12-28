// Exercise the real event handlers with a small in-memory Herdr host.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { collectResults } from "../mods/agent-results/results.js";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const source = read("mods/agent-results/main.js")
  .replace(/^import \{[^}]+\} from "[^"]+";$/gm, "")
  .replace("export default class", "class");
const preview = "https://preview.example.org/cart?p=2#order";
const labels = link => ({ "result.title": "Checkout", "result.link": link, "result.at": "1760000000" });

function setup(options = {}) {
  const ui = {
    panels: ["files", "changes", "my-tools"], changes: [], commands: [], toasts: [], dismissed: [],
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
    View: class {}, div: element, svg: element, h_flex: element, v_flex: element,
    collectResults, theme: () => ({}), layout: () => ui.root,
    checking: () => ui.checking, props: () => options,
    terminals: () => ui.terms, panes: () => ui.panes, spaces: () => ui.spaces,
    closeOverlay: id => ui.dismissed.push(id), notify: n => ui.toasts.push(n),
    shared: key => key === "workspace.panels" ? ui.panels : undefined,
    setShared(key, value) { ui.panels = Array.from(value); ui.changes.push(key); },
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
  assert.ok(ui.text.includes("1"));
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

test("the empty and help views provide instructions without publishing or opening anything", () => {
  const ui = setup();
  ui.panel.init();
  ui.render();
  ui.click("help");
  ui.render();
  ui.click("instructions");
  assert.match(ui.clipboard[0], /hc label "\$HC_TERMINAL_ID"/);
  ui.terms = [];
  ui.render();
  assert.ok(ui.text.includes("No results in this tab yet"));
  assert.equal(ui.nodes.has("source-t5"), false);
  assert.deepEqual([ui.links, ui.commands, ui.changes], [[], [], []]);
});

test("the palette opens the mod without docking it, and every shipped icon exists", () => {
  const manifest = JSON.parse(read("mods/agent-results/mod.json"));
  assert.equal(manifest.place, "none");
  assert.equal(manifest.palette[0].command, "mod.open");
  assert.equal(manifest.palette[0].args.name, "agent-results");
  for (const [, name] of source.matchAll(/icon\("([a-z]+)"/g))
    assert.ok(read("mods/agent-results/" + name + ".svg").startsWith("<svg"));
});
