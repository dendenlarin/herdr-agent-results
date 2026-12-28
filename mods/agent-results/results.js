// Reject controls, line separators, hidden direction changes and unpaired surrogates.
const unsafe = /[\x00-\x1f\x7f-\x9f\u00ad\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ud800-\udfff\ufeff]/u;

function text(value) {
  return typeof value === "string" && !unsafe.test(value) ? value.trim() : "";
}

function validHost(host) {
  if (host.startsWith("[")) {
    const sides = host.slice(1, -1).split("::");
    const groups = sides.flatMap(side => side ? side.split(":") : []);
    return groups.every(group => /^[a-f\d]{1,4}$/i.test(group)) &&
      (sides.length === 1 ? groups.length === 8 : sides.length === 2 && groups.length < 8);
  }
  if (host.length > 253) return false;
  const parts = host.split(".");
  // Browsers can interpret shorter, octal and hexadecimal hosts as IP addresses.
  if (/^(?:\d+|0x[a-f\d]*)$/i.test(parts[parts.length - 1])) {
    return parts.length === 4 && parts.every(p => /^(?:0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255);
  }
  return parts.every(p => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(p));
}

export function linkKind(link) {
  if (!link || text(link) !== link) return;
  if (/^~?\/(?![\\/])/.test(link)) return "path";
  if (/^(?:[a-z]:[\\/](?![\\/])|\\\\[a-z\d][\w.-]*\\[^\\/])/i.test(link) &&
      !/[<>:"|?*]/.test(link.slice(2))) return "path";

  // QuickJS may have no URL constructor. Keep the authority grammar narrow.
  const url = /^https?:\/\/([a-z\d.-]+|\[[a-f\d:]+\])(?::(\d{1,5}))?(?:[/?#][^\s\\<>"`{}|^]*)?$/i.exec(link);
  if (!url || !validHost(url[1])) return;
  const port = Number(url[2]);
  if (url[2] && (port < 1 || port > 65535)) return;
  try {
    const decoded = decodeURIComponent(link);
    if (!unsafe.test(decoded) && !decoded.includes("\\")) return "url";
  } catch {
    // Malformed percent escapes.
  }
}

function active(items) {
  if (!Array.isArray(items)) return;
  const selected = items.filter(item => item?.active === true);
  if (selected.length === 1) return selected[0];
}

function machine(address) {
  const slash = address.lastIndexOf("/");
  return slash < 0 ? null : address.slice(0, slash);
}

function owner(address, owners, parents) {
  const path = [];
  while (address && !owners.has(address)) {
    path.push(address);
    owners.set(address, null); // A cycle ends here on the next visit.
    address = parents.get(address);
  }
  const pane = owners.get(address);
  for (const child of path) owners.set(child, pane);
  return pane;
}

function seconds(value) {
  if (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value)) return 0;
  const n = Number(value);
  return n <= Number.MAX_SAFE_INTEGER ? n : 0;
}

/** Resolve every row against the current tab, even on a delayed click. */
export function collectResults(snapshot, history = []) {
  const { terminals, spaces, panes } = snapshot ?? {};
  const space = active(spaces);
  const tab = active(space?.tabs);
  if (!text(tab?.id) || !Array.isArray(terminals) || !Array.isArray(panes)) return [];
  if (spaces.some(s => Array.isArray(s?.tabs) && s.tabs.some(t => t !== tab && t?.id === tab.id))) return [];
  const tabMachine = machine(tab.id) ?? space.machine;
  if (space.machine !== undefined && space.machine !== tabMachine) return [];

  // A foreign or ambiguous pane must stop the search, even if its parent is here.
  const owners = new Map();
  for (const pane of panes) {
    const address = pane?.terminal;
    if (!text(address)) continue;
    const sameMachine = tabMachine === undefined || machine(address) === tabMachine;
    if (!sameMachine || pane.tab !== tab.id) owners.set(address, null);
    else if (!owners.has(address)) owners.set(address, pane);
  }

  const parents = new Map();
  for (const terminal of terminals) {
    const address = terminal?.address;
    if (!text(address)) continue;
    const parent = terminal.parent;
    const conflict = parents.has(address) && parents.get(address) !== parent;
    parents.set(address, !conflict && text(parent) && machine(parent) === machine(address) ? parent : null);
  }

  const results = new Map();
  for (const terminal of terminals) {
    const labels = terminal?.labels;
    const title = text(labels?.["result.title"]);
    if (!title) continue;
    const address = terminal.address;
    const pane = owner(address, owners, parents);
    if (!pane) continue;
    const link = labels["result.link"];
    const kind = linkKind(link);
    if (!kind) continue;
    const at = seconds(labels["result.at"]);
    if (results.has(address)) {
      if (results.get(address).at >= at) continue;
      results.delete(address); // Preserve the winning publication's position on ties.
    }
    const name = (pane.terminal === address && text(pane.name)) || text(terminal.name) ||
      text(terminal.program?.name) || text(terminal.program) || address;
    results.set(address, { address, name, title, link, kind, at });
  }
  const rows = [...results.values()];
  if (!history.length) return rows.sort((a, b) => b.at - a.at);

  const current = new Map();
  for (const terminal of terminals) {
    if (terminal?.address) current.set(terminal.address, current.has(terminal.address) ? null : terminal);
  }
  for (const item of history) {
    const { address } = item;
    // A vanished helper can still have an adopted parent. Never fall back to
    // that parent if a terminal with the original address exists anywhere.
    const closed = !current.has(address);
    const target = closed ? item.owner : item;
    if (!target || machine(target.address) !== null || machine(address) !== null) continue;
    const terminal = current.get(target.address);
    if (!terminal || terminal.created_ms !== target.created) continue;
    const pane = owner(target.address, owners, parents);
    if (!pane || (closed && pane.terminal !== target.address)) continue;
    const name = (!closed && pane.terminal === address && text(pane.name)) ||
      (!closed && text(terminal.name)) || text(item.name) || (item.agent === "codex" ? "Codex" : "Claude Code");
    rows.push({ ...item, name, closed });
  }
  return rows.sort((a, b) => b.at - a.at);
}
