import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  checking, closeOverlay, layout, notify, panes, props, run, setShared, shared, spaces, terminals, theme,
} from "herdr";
import { collectResults } from "./results.js";

const panel = "results";
const repo = "https://github.com/dendenlarin/herdr-agent-results";
const icon = (name, size = 16) => svg(`mods/agent-results/${name}.svg`).size(size).flex_none();
const stop = (_event, cx) => cx.stop_propagation();
const results = () => collectResults({ terminals: terminals(), panes: panes(), spaces: spaces() });

const instructions = [
  "When the requested work is ready, publish the main result in Herdr.",
  "Check that HC_TERMINAL_ID belongs to your terminal with hc get and verify its foreground directory. Skip publication if unsure.",
  "If this terminal is temporary, send the result to your parent agent to publish on its own terminal instead.",
  "Replace the example with a short title and the actual HTTP(S) URL or absolute file path. Quote each argument safely.",
  "Never publish credentials, signed links or private details. Keep your normal final reply.",
  'hc label "$HC_TERMINAL_ID" "result.title=Checkout preview" "result.link=https://example.com/checkout" "result.at=$(date +%s)"',
].join("\n");

function node(root, id) {
  if (root?.id === id) return root;
  for (const child of root?.children ?? []) {
    const found = node(child, id);
    if (found) return found;
  }
}

function glyph(row, t) {
  if (row.kind === "path") return icon("file", 18).text_color(t.working);
  if (/^https?:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/i.test(row.link))
    return icon("pull", 18).text_color(t.done);
  return icon("preview", 18).text_color(t.accent);
}

function published(at) {
  if (!at) return "";
  const d = new Date(at * 1000);
  if (!Number.isFinite(d.getTime())) return "";
  const time = [d.getHours(), d.getMinutes()].map(n => String(n).padStart(2, "0")).join(":");
  if (d.toDateString() === new Date().toDateString()) return time;
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, "0")).join("-");
}

function control(t, id, label, content, action) {
  return h_flex().id(id).h(26).min_w(26).px(5).flex_none().items_center().justify_center()
    .gap(5).rounded(6).text_size(12).text_color(t.muted).cursor_pointer()
    .accessibility_label(label).tooltip(label)
    .hover(s => s.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", stop)
    .on_click((event, cx) => { stop(event, cx); action(cx); }).child(content);
}

export default class AgentResults extends View {
  init() {
    this.options = props() ?? {};
    if (!this.options.button || checking() || !node(node(layout(), "panel-body"), panel)) return;
    // The built-in tabs restore the selected side panel per space.
    const panels = shared("workspace.panels") ?? ["files", "changes"];
    if (Array.isArray(panels) && !panels.includes(panel)) setShared("workspace.panels", [...panels, panel]);
  }

  close() {
    this.timer?.cancel();
  }

  dismiss() {
    if (this.options.overlay) closeOverlay(this.options.overlay);
    else run("layout.hide", { id: "panel" });
  }

  button(t, count) {
    const root = layout(), body = node(root, "panel-body"), side = node(root, "panel");
    const on = side && !side.hidden && body?.active === panel;
    return h_flex().size_full().items_center().justify_end().pr(10).bg(t.chrome).border_b(1).border_color(t.border)
      .child(h_flex().id("results-toggle").h(27).px(7).gap(5).items_center().rounded(6).cursor_pointer()
        .text_size(12).text_color(on ? t.foreground : t.muted).bg(on ? t.selected : t.chrome)
        .accessibility_label(`Results in this tab: ${count}`)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(() => {
          if (on) return this.dismiss();
          if (!side || !node(body, panel)) return run("mod.open", { name: "agent-results" });
          run("layout.select", { stack: "panel-body", child: panel });
          run("layout.show", { id: "panel" });
        })
        .child(icon("results", 15)).child("Results")
        .when(count > 0, el => el.child(div().flex_none().rounded(6).px(4).bg(t.raised)
          .text_color(t.accent).text_size(11).font_semibold().child(count > 99 ? "99+" : String(count)))));
  }

  copy(cx, text, key) {
    cx.write_to_clipboard(text);
    this.copied = key;
    this.timer?.cancel();
    this.timer = cx.timer.after(1550, next => { this.copied = null; next.notify(); });
    cx.notify();
  }

  // A click can arrive after a tab switch or a new publication on the same terminal.
  use(row, action, cx) {
    const { address, title, link, at } = row;
    const matches = results().some(r => r.address === address && r.title === title && r.link === link && r.at === at);
    if (!matches) {
      notify({ title: "Result changed", body: "Choose the current result in this tab.", level: "warning" });
      cx.notify();
      return;
    }
    if (action === "source") {
      const pane = panes().find(p => p.terminal === address)?.pane;
      if (!pane && !terminals().some(t => t.address === address && t.state === "live"))
        return notify({ title: "Terminal has closed", body: address });
      if (this.options.overlay) this.dismiss();
      return pane ? run("pane.focus", { pane }) : run("terminal.peek", { terminal: address });
    }
    if (action === "copy" || row.kind === "path") return this.copy(cx, link, address + "|" + link);
    try { cx.open_url(link); }
    catch { notify({ title: "Could not open this link", body: "Copy the address to inspect it.", level: "warning" }); }
  }

  row(t, r) {
    const { address, name, title, link, kind, at } = r;
    const web = kind === "url";
    const copied = this.copied === address + "|" + link;
    const primary = web ? "Open in browser" : "Copy file path";
    const open = (_event, cx) => this.use(r, "open", cx);
    return v_flex().id("row-" + address).flex_none().py(11).px(3).gap(5).border_b(1).border_color(t.border)
      .child(h_flex().gap(8).items_center()
        .child(glyph(r, t))
        .child(div().id("title-" + address).flex_1().min_w(0).truncate().text_size(14).font_semibold()
          .cursor_pointer().tooltip(title + "\n" + link).hover(s => s.text_color(t.accent))
          .on_click(open).child(title))
        .child(control(t, "copy-" + address, copied ? "Copied" : web ? "Copy link" : primary,
          copied ? icon("check").text_color(t.done) : icon("copy"), cx => this.use(r, "copy", cx))))
      .child(h_flex().id("target-" + address).pl(26).pr(5).gap(6).items_center().cursor_pointer()
        .text_size(12).text_color(web ? t.accent : t.muted).hover(s => s.text_color(t.foreground))
        .tooltip(link).accessibility_label(primary + ": " + link).on_click(open)
        .child(div().flex_1().min_w(0).truncate().when(!web, el => el.text_ellipsis_start()).child(link))
        .when(web, el => el.child(icon("open", 14))))
      .child(h_flex().pl(26).pr(5).gap(6).items_center().text_color(t.dim).text_size(11.5)
        .when(Boolean(name && name !== address), el => el.child(div().min_w(0).truncate().text_color(t.muted).child(name)))
        .child(div().id("source-" + address).max_w(154).truncate().text_ellipsis_start().px(5).py(2).rounded(4)
          .text_color(t.muted).bg(t.raised).cursor_pointer().tooltip("Show terminal " + address)
          .hover(s => s.text_color(t.foreground).bg(t.hover))
          .on_click((_e, cx) => this.use(r, "source", cx)).child(address))
        .child(div().flex_1())
        .child(div().flex_none().child(published(at))));
  }

  guide(t, empty) {
    const copied = this.copied === "instructions";
    return v_flex().px(8).py(16).gap(10).text_size(13)
      .child(icon("results", 25).text_color(t.accent))
      .child(div().font_semibold().text_size(14).child(empty ? "No results in this tab yet" : "Publish a result"))
      .child(div().whitespace_normal().line_height(1.45).text_color(t.muted)
        .child("Copy the instructions into an agent’s chat. Its latest link or file path will appear here when the work is ready."))
      .child(h_flex().items_center().gap(6)
        .child(control(t, "instructions", "Copy instructions for your agent", icon(copied ? "check" : "copy", 14),
          cx => this.copy(cx, instructions, "instructions")).bg(t.raised).text_color(copied ? t.done : t.foreground)
          .child(copied ? "Copied" : "Copy instructions"))
        .child(control(t, "docs", "Read the publishing guide", "Guide", cx => cx.open_url(repo + "#publish-a-result"))
          .child(icon("open", 13))));
  }

  render() {
    const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
    const rows = results();
    if (this.options.button) return this.button(t, rows.length);
    const dialog = Boolean(this.options.overlay);
    const guide = !rows.length || this.help;
    const header = h_flex().flex_none().h(44).pl(17).pr(10).gap(4).items_center()
      .child(div().text_size(14).font_semibold().child("Results"))
      .when(rows.length > 0, el => el.child(div().px(4).text_size(12).text_color(t.dim).child(String(rows.length))))
      .child(div().flex_1())
      .when(rows.length > 0, el => el.child(control(t, "help", "How to publish", icon("help"),
        cx => { this.help = !this.help; cx.notify(); }).when(Boolean(this.help), b => b.bg(t.selected))))
      .child(control(t, "close", "Close results", icon("close", 15), () => this.dismiss()));
    return v_flex().id("results").w_full().min_h(0).bg(dialog ? t.popover : t.background).text_color(t.foreground)
      .when(!dialog, el => el.h_full())
      .when(dialog, el => el.h(58 + Math.min(420, (guide ? 208 : 0) + rows.length * 100)))
      .child(header)
      .child(v_flex().id("results-list").flex_1().min_h(0).px(13).pb(8).overflow_y_scrollbar()
        .when(Boolean(guide), el => el.child(this.guide(t, !rows.length).flex_none()))
        .children(rows.map(r => this.row(t, r))));
  }
}
