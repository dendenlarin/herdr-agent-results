import { extractArtifacts } from "./artifacts.js";

const local = row => typeof row?.address === "string" && /^t[a-z0-9]{1,24}$/.test(row.address) &&
  Number.isSafeInteger(row.created) && row.created > 0;
const invisible = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u00ad\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ud800-\udfff\ufeff]/gu;

// Parse and extract once on disk changes. Only the tab membership changes on render.
export function parseFeed(raw) {
  if (raw == null) return [];
  const file = JSON.parse(raw);
  if (file?.version !== 1 || !Array.isArray(file.items)) throw new Error("Unrecognized answer history");
  const items = [], ids = new Set();
  for (const row of file.items.slice(0, 100)) {
    if (!local(row) || !["codex", "claude"].includes(row.agent) ||
        typeof row.id !== "string" || !/^[0-9a-f]{32}$/.test(row.id) || ids.has(row.id) ||
        !Number.isSafeInteger(row.at) || row.at <= 0 ||
        typeof row.text !== "string" || !row.text.trim() || row.text.length > 49152) continue;
    const message = row.text.replace(/\r\n?/g, "\n").replace(invisible, "�").trim();
    ids.add(row.id);
    items.push({
      id: row.id, address: row.address, created: row.created, at: row.at / 1000,
      name: row.name, agent: row.agent, owner: local(row.owner) ? row.owner : null,
      message, summary: excerpt(message), cut: row.cut === true,
      // Never derive a destination from sanitized or truncated input.
      artifacts: extractArtifacts(row.cut ? row.text.slice(0, row.text.lastIndexOf("\n") + 1) : row.text),
    });
  }
  return items;
}

function excerpt(message) {
  const start = message.slice(0, 700);
  const paragraph = start.split(/\n\s*\n/, 1)[0];
  const clean = (paragraph.length >= 48 ? paragraph : start)
    .replace(/!?\[([^\]\n]+)\]\([^\n)]*\)/g, "$1")
    .replace(/(^|\n)\s*#{1,6}\s+/g, " ")
    .replace(/\*\*|__|\x60/g, "").replace(/\s+/g, " ").trim();
  const chars = Array.from(clean || message);
  if (chars.length <= 120) return chars.join("");
  const prefix = chars.slice(0, 119).join("");
  const space = prefix.lastIndexOf(" ");
  return (space > 85 ? prefix.slice(0, space) : prefix).trimEnd() + "…";
}

// Aggregate read receipts by opaque ID only. No message content goes into shared.json.
export function readIds(value) {
  return new Set(Array.isArray(value) ? value.filter(id => typeof id === "string" && /^[0-9a-f]{32}$/.test(id)) : []);
}
