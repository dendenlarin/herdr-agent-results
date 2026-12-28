import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, TextView } from "gpui-base";
import {
  appHome, checking, closeOverlay, layout, notify, panes, props, readTextFile, run, setShared, shared, spaces, terminals, theme, watchFolder,
} from "herdr";
import { parseFeed, readIds } from "./feed.js";
import { collectResults } from "./results.js";

const panel = "results";
const repo = "https://github.com/dendenlarin/herdr-agent-results";
const icon = (name, size = 16) => svg(`mods/agent-results/${name}.svg`).size(size).flex_none();
const stop = (_event, cx) => cx.stop_propagation();
const receiptKey = "agent-results.read";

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
  init(_props, cx) {
    this.options = props() ?? {};
    this.history = [];
    if (checking()) return;
    if (cx) this.listen(cx);
    if (!this.options.button || !node(node(layout(), "panel-body"), panel)) return;
    // The built-in tabs restore the selected side panel per space.
    const panels = shared("workspace.panels") ?? ["files", "changes"];
    if (Array.isArray(panels) && !panels.includes(panel)) setShared("workspace.panels", [...panels, panel]);
  }

  listen(cx) {
    const dir = appHome().replace(/\/+$/, "") + "/data/agent-results";
    cx.spawn(async next => {
      while (!this.closed) {
        // Arm the watch before reading, so an atomic rename during the read isn't lost.
        let signal;
        try {
          this.watcher = watchFolder(dir);
          signal = this.watcher.then(paths => paths.length > 0, () => false);
        } catch { /* A missing folder can appear when setup completes. */ }
        try {
          const raw = await readTextFile(dir + "/feed.json");
          if (this.closed) return;
          if (this.failed || this.raw !== raw) {
            this.history = parseFeed(raw);
            this.raw = raw;
            this.failed = false;
            next.notify();
          }
        } catch {
          if (this.closed) return;
          this.failed = true;
          this.history = [];
          next.notify();
        }
        if (!signal || !await signal) break;
      }
      if (!this.closed) this.retry = next.timer.after(5000, later => this.listen(later));
    });
  }

  close() {
    this.closed = true;
    this.watcher?.cancel();
    this.retry?.cancel();
    this.timer?.cancel();
  }

  rows() {
    return collectResults({ terminals: terminals(), panes: panes(), spaces: spaces() }, this.history);
  }

  mark(rows) {
    const read = readIds(shared(receiptKey));
    const before = read.size;
    for (const row of rows) if (row.id) read.add(row.id);
    if (before !== read.size) setShared(receiptKey, [...read].slice(-200));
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
        .accessibility_label(`Unread replies in this tab: ${count}`)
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

  // A click can arrive after a tab switch, a terminal replacement or a history update.
  use(row, action, cx, artifact = row) {
    const { address } = row;
    const valid = this.rows().some(r => r.address === address && r.at === row.at && (row.id
      ? r.id === row.id && r.message === row.message && r.closed === row.closed &&
        (artifact === row || r.artifacts.some(a => a.link === artifact.link && a.kind === artifact.kind))
      : !r.id && r.title === row.title && r.link === row.link));
    if (!valid) {
      notify({ title: "Result changed", body: "Choose the current result in this tab.", level: "warning" });
      cx.notify();
      return;
    }
    if (row.id) this.mark([row]);
    if (action === "read") return;
    if (action === "expand") {
      this.expanded = this.expanded === row.id ? null : row.id;
      return cx.notify();
    }
    if (action === "reply") return this.copy(cx, row.message, row.id);
    if (action === "source") {
      const pane = panes().find(p => p.terminal === address)?.pane;
      if (row.closed || (!pane && !terminals().some(t => t.address === address && t.state === "live")))
        return notify({ title: "Terminal has closed", body: address });
      if (this.options.overlay) this.dismiss();
      return pane ? run("pane.focus", { pane }) : run("terminal.peek", { terminal: address });
    }
    const { link, kind } = artifact;
    if (action === "copy" || kind === "path") return this.copy(cx, link, (row.id || address) + "|" + link);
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

  artifact(t, row, item, index) {
    const key = row.id + "-" + index;
    const web = item.kind === "url";
    const label = web ? "Open in browser" : "Copy file path";
    const copied = this.copied === row.id + "|" + item.link;
    return h_flex().flex_none().items_center().gap(4)
      .child(h_flex().id("target-" + key).flex_1().min_w(0).h(24).items_center().gap(6).cursor_pointer()
        .text_size(12).text_color(web ? t.accent : t.muted).hover(s => s.text_color(t.foreground))
        .tooltip(item.link).accessibility_label(label + ": " + item.link)
        .on_click((_e, cx) => this.use(row, "open", cx, item))
        .child(glyph(item, t).size(15))
        .child(div().flex_1().min_w(0).truncate().when(!web, el => el.text_ellipsis_start()).child(item.link))
        .when(web, el => el.child(icon("open", 13))))
      .child(control(t, "copy-" + key, copied ? "Copied" : web ? "Copy link" : label,
        copied ? icon("check", 14).text_color(t.done) : icon("copy", 14),
        cx => this.use(row, "copy", cx, item)));
  }

  body(row, expanded) {
    if (!expanded) return row.summary;
    // Keep image labels and links, but never render a remote image or raw HTML.
    const markdown = row.message.replace(/!\[/g, "[");
    return TextView.markdown("reply-text-" + row.id, markdown)
      .raw_html(false).selectable(true).scrollable(false)
      .on_link_click((url, cx) => {
        const item = row.artifacts.find(a => a.link === url);
        if (item) this.use(row, "open", cx, item);
      });
  }

  reply(t, row, unread) {
    const { id, address, name, artifacts } = row;
    const expanded = this.expanded === id, copied = this.copied === id;
    const shown = expanded ? artifacts : artifacts.slice(0, 2);
    const more = artifacts.length - shown.length;
    const expandable = row.cut || artifacts.length > 2 || row.summary !== row.message;
    const caption = !expandable ? "Mark as read" : expanded ? "Show less" : more ? "Full reply  ·  +" + more + " more" : "Full reply";
    return v_flex().id("row-" + id).flex_none().py(10).px(3).gap(4).border_b(1).border_color(t.border)
      .child(h_flex().items_center().gap(7)
        .when(unread, el => el.child(div().size(6).flex_none().rounded(3).bg(t.accent).tooltip("Unread")))
        .child(div().min_w(0).truncate().text_size(13).font_semibold().tooltip(name).child(name))
        .child(div().id("source-" + id).max_w(100).truncate().text_ellipsis_start().text_size(11)
          .px(5).py(2).rounded(4).text_color(t.muted).bg(t.raised).tooltip(row.closed ? "Terminal closed" : "Show terminal " + address)
          .when(!row.closed, el => el.cursor_pointer().hover(s => s.text_color(t.foreground).bg(t.hover))
            .on_click((_e, cx) => this.use(row, "source", cx)))
          .child(address))
        .child(div().flex_1())
        .child(div().flex_none().text_color(t.dim).text_size(11).child(published(row.at)))
        .child(control(t, "reply-" + id, copied ? "Copied" : "Copy reply",
          copied ? icon("check", 15).text_color(t.done) : icon("copy", 15), cx => this.use(row, "reply", cx))))
      .child(div().w_full().min_w(0).whitespace_normal().line_height(1.42).text_size(13)
        .text_color(t.foreground).child(this.body(row, expanded)))
      .when(expanded && row.cut, el => el.child(div().text_size(12).text_color(t.muted)
        .child("Saved the first 48 KiB. See the terminal for the rest.")))
      .children(shown.map((item, index) => this.artifact(t, row, item, index)))
      .when(Boolean(expandable || unread), el => el.child(h_flex()
        .child(control(t, "expand-" + id, caption, caption, cx => this.use(row, expandable ? "expand" : "read", cx))
          .px(0).h(21).text_color(expandable ? t.accent : t.muted))));
  }

  guide(t, empty) {
    return v_flex().px(5).py(16).gap(9).text_size(13)
      .child(icon("results", 22).text_color(t.accent))
      .child(div().font_semibold().text_size(14).child(empty ? "No replies in this tab yet" : "Automatic replies"))
      .child(div().whitespace_normal().line_height(1.45).text_color(t.muted)
        .child("Connect Codex or Claude Code once. Final replies from local Herdr terminals will appear here. Review the Stop hook in Codex /hooks."))
      .child(div().whitespace_normal().line_height(1.45).text_color(t.muted)
        .child("Expand or copy to mark a reply as read. Links open on click. File paths only copy."))
      .child(h_flex().child(control(t, "docs", "Read the setup guide", "Setup guide",
        cx => cx.open_url(repo + "#automatic-replies")).child(icon("open", 13)).bg(t.raised).text_color(t.foreground)));
  }

  render() {
    const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
    const all = this.rows(), read = readIds(shared(receiptKey));
    const unread = row => Boolean(row.id && !read.has(row.id));
    if (this.options.button) return this.button(t, all.filter(unread).length);
    const artifacts = all.filter(r => !r.id || r.artifacts.length);
    const rows = this.onlyArtifacts ? artifacts : all;
    const dialog = Boolean(this.options.overlay);
    const guide = !all.length || this.help;
    const header = h_flex().flex_none().h(42).pl(16).pr(10).gap(4).items_center()
      .child(div().text_size(14).font_semibold().child("Results"))
      .child(div().flex_1())
      .when(rows.some(unread), el => el.child(control(t, "read", "Mark listed replies as read", icon("check"),
        () => {
          const ids = new Set(rows.map(r => r.id));
          this.mark(this.rows().filter(r => ids.has(r.id)));
        })))
      .when(all.length > 0, el => el.child(control(t, "help", "Automatic replies", icon("help"),
        cx => { this.help = !this.help; cx.notify(); }).when(Boolean(this.help), b => b.bg(t.selected))))
      .child(control(t, "close", "Close results", icon("close", 15), () => this.dismiss()));
    const filter = (value, label, count) => control(t, "filter-" + label, label, label,
      cx => { this.onlyArtifacts = value; this.expanded = null; cx.notify(); })
      .px(8).child(div().text_size(11).text_color(t.muted).child(String(count)))
      .when(Boolean(this.onlyArtifacts) === value, el => el.bg(t.selected).text_color(t.foreground));
    return v_flex().id("results").w_full().min_h(0).bg(dialog ? t.popover : t.background).text_color(t.foreground)
      .when(!dialog, el => el.h_full())
      .when(dialog, el => el.h(!all.length ? 300 : 500))
      .child(header)
      .when(all.length > 0, el => el.child(h_flex().flex_none().items_center().gap(5).px(13).pb(8)
        .border_b(1).border_color(t.border)
        .child(filter(false, "All", all.length)).child(filter(true, "Artifacts", artifacts.length))))
      .child(v_flex().id("results-list").flex_1().min_h(0).px(13).pb(8).overflow_y_scrollbar()
        .when(Boolean(this.failed), el => el.child(div().py(8).text_size(12).text_color(t.muted)
          .child("Could not read the local answer history.")))
        .when(Boolean(guide), el => el.child(this.guide(t, !all.length).flex_none()))
        .when(Boolean(all.length && !rows.length), el => el.child(div().py(16).text_size(13).text_color(t.muted)
          .child("No links or file paths in this tab yet.")))
        .children(rows.map(r => r.id ? this.reply(t, r, unread(r)) : this.row(t, r))));
  }
}
