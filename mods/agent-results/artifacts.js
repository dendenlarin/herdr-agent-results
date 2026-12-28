import { linkKind } from "./results.js";

const limit = 16;

// Only local file URIs can become copyable paths. Never decode a URL for display.
function filePath(uri) {
  if (/[?#\\]|%2f|%5c/i.test(uri)) return;
  try {
    const path = decodeURIComponent(uri.slice("file://".length));
    return /^\/[a-z]:\//i.test(path) ? path.slice(1) : path;
  } catch {
    // Malformed percent escapes.
  }
}

// Remove prose punctuation, but keep balanced brackets in paths, queries and IPv6 hosts.
function bareLink(value) {
  let round = 0, square = 0;
  for (const c of value) {
    if (c === "(") round++;
    if (c === ")") round--;
    if (c === "[") square++;
    if (c === "]") square--;
  }
  let end = value.length;
  while (end) {
    const c = value[end - 1];
    if (c === ")" && round < 0) round++;
    else if (c === "]" && square < 0) square++;
    else if (!".,;:!?…。，、！？；：\"'»”’>}*".includes(c)) break;
    end--;
  }
  return value.slice(0, end);
}

// Consume the entire destination, even if it is rejected. A label or part of
// an invalid URL must not be offered as a separate link.
function markdownLink(line, tokens) {
  let start = tokens.lastIndex;
  while (line[start] === " ") start++;
  const windows = /^(?:[a-z]:[\\/]|\\\\)/i.test(line.slice(start, start + 3));
  let depth = 1;
  for (let i = start; i < line.length; i++) {
    if (!windows && line[i] === "\\" && (line[i + 1] === "(" || line[i + 1] === ")")) {
      i++;
      continue;
    }
    if (line[i] === "(") depth++;
    if (line[i] === ")") depth--;
    if (depth) continue;
    tokens.lastIndex = i + 1;
    while (line[i - 1] === " ") i--;
    let value = line.slice(start, i).replace(/ (?:"[^"]*"|'[^']*')$/, "");
    if (value.startsWith("<") && value.endsWith(">")) value = value.slice(1, -1);
    return windows ? value : value.replace(/\\([()])/g, "$1");
  }
  tokens.lastIndex = line.length;
}

// Relative filenames are copy-only. Require explicit Markdown or inline code
// and a recognizable file extension. Never resolve a path against a guessed cwd.
function relativeFile(value) {
  if (value.startsWith("/") || value.startsWith("~") || /[:<>\\?#%"|*]/.test(value)) return false;
  const path = value.replace(/^\.\//, "");
  if (/^[^/]*\s/.test(path) || path.trim() !== path) return false;
  return !/(^|\/)\.{0,2}(\/|$)/.test(path) && linkKind("/" + path) === "path" &&
    /\.(?:md|txt|pdf|docx?|xlsx?|pptx?|csv|html?|json|xml|ya?ml|log|zip|png|jpe?g|gif|webp|svg|mp4|mov|webm|wav|mp3)$/i.test(path);
}

/** Find destinations in a final answer without resolving or opening them. */
export function extractArtifacts(text) {
  if (typeof text !== "string") return [];
  const found = new Map();
  let fence;
  for (const line of text.split(/\r?\n/)) {
    const marker = /^[ \t>]*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (marker?.[1].startsWith(fence) && !line.slice(marker[0].length).trim()) fence = undefined;
      continue;
    }
    if (marker) {
      fence = marker[1];
      continue;
    }

    // Labels stop at the next bracket, so a long run of '[' costs linear time.
    // Consume other schemes whole to avoid finding paths inside rejected URLs.
    const tokens = /\[[^\[\]]*\]\(|`+|<[a-z]+:\/\/[^ <>]*>|(?:^|[ \t\[])[({"'«“‘*]*((?:[a-z]+:\/\/|~?\/|[a-z]:[\\/]|\\\\)[^ `]*)/gi;
    let match;
    while ((match = tokens.exec(line))) {
      let link;
      if (match[1]) {
        link = bareLink(match[1]);
      } else if (match[0][0] === "<") {
        link = match[0].slice(1, -1);
      } else if (match[0][0] === "`") {
        const end = line.indexOf(match[0], tokens.lastIndex);
        if (end < 0) break;
        link = line.slice(tokens.lastIndex, end);
        tokens.lastIndex = end + match[0].length;
      } else {
        link = markdownLink(line, tokens);
      }

      if (link && /^file:\/\/\//i.test(link)) link = filePath(link);
      if (!link || link === "/" || link === "~/" || found.has(link)) continue;
      // Slash commands such as /hooks and /plan are common in agent replies.
      if (/^\/[a-z][a-z0-9_-]*$/i.test(link)) continue;
      const explicit = !match[1] && match[0][0] !== "<";
      const kind = linkKind(link) || (explicit && relativeFile(link) ? "path" : null);
      if (kind) found.set(link, { link, kind });
      if (found.size === limit) return [...found.values()];
    }
  }
  return [...found.values()];
}
