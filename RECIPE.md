# Agent Results

Read the latest replies from local agents in the active Herdr tab. The feed includes helpers launched under a pane. A reply can be a question, a failure report or a completed deliverable.

![Agent Results in the right panel](preview.png)

## What you see

The Results button sits beside Files and Changes. Its badge counts unread automatic replies in this tab. The panel header contains a checkmark for the listed replies, setup help and a close button. All and Artifacts count replies. A reply with three links still counts once.

Rows show a dot for unread replies, a source name, terminal address, time and a short excerpt. Expand one reply at a time to read its Markdown. File, preview and pull request icons use the current theme. Only the first two destinations show while collapsed. A full short message can be marked read directly.

## How it behaves

- Working, idle, blocked and done remain Herdr terminal states. The mod never infers success from them. Each local agent's Stop handler supplies the final reply. A terminal with no final message adds nothing.
- Selecting **Artifacts** hides text-only answers. Expanding, copying, opening a result or following its source marks that reply read. The panel's checkmark marks only the visible list, including items below the fold. Switching tabs recomputes membership.
- Click a terminal ID to focus its pane or peek at a live helper. The address of a removed helper becomes inactive. Click HTTP(S) addresses to open them in the browser. File paths only copy. The panel does not open files, render remote images or run text from replies.
- The command palette opens **Agent Results** in a 500 px dialog. Esc closes it. The side panel is optional.

## Install or upgrade

1. Read the Herdr app home's `AGENTS.md`. Honor `$HERDR_APP_HOME`, defaulting to `~/.config/herdr-app`. Inspect the current layout with `herdr-app status`.
2. Explain the integration before enabling it. An optional user-level Stop hook runs a Python script, calls local `hc get` and checks process ancestry with `/bin/ps`. It stores final answers locally. Only connect clients the person chooses. Never grant hook trust silently.
3. Back up the current mod and any layout you will edit. Follow the [manual installation](README.md#install). Copy the complete mod including `hook/results.py`. Write `mod.json` first and `main.js` last. The app supplies editor files and type declarations. Keep existing shortcuts and any existing Results blocks.
4. Use the palette alone or add the [side panel](#side-panel). For automatic replies, run the [one-time setup](README.md#automatic-replies) from the installed copy. Launch a new client and review the new hook before testing.
5. The connector edits `$CODEX_HOME/hooks.json` or `$CLAUDE_CONFIG_DIR/settings.json`, defaulting to `~/.codex` and `~/.claude`. It preserves unrelated handlers and creates a timestamped backup of an existing configuration before writing. It leaves Codex's `notify` and `config.toml` alone. Codex manages trust through its own menu.

## Side panel

Use the active custom layout when possible. Keep the tab bar, other panels, sizes, headers and current selection intact. On the built-in layout, use [main-results.json](examples/main-results.json) as a separate layout or clone the installed layout before editing. The example is based on Herdr 0.1.21. Do not overwrite another layout with the same name.

**1. Add the button after the tab strip.** If the existing tabs already sit inside a row, append only the `results-button` block. Otherwise wrap the current tabs block in a row. Move its fixed height to that row. Keep its original content, including the mod name and props. The stock example uses `sheet-tabs`. An older personal layout might use `tabs`.

```json
{
  "id": "tab-bar", "type": "row", "size": { "px": 46 }, "resizable": false,
  "children": [
    { "id": "tabs", "type": "block", "window_drag": true, "content": { "mod": "sheet-tabs" } },
    { "id": "results-button", "type": "block", "size": { "px": 106 }, "window_drag": true,
      "content": { "mod": "agent-results", "props": { "button": true } } }
  ]
}
```

**2. Add the Results view.** Append this block to the `children` of the `panel-body` stack inside `panel`. Keep the current `active` child. On upgrade, reuse the existing blocks.

```json
{ "id": "results", "type": "block", "content": { "mod": "agent-results" } }
```

The button registers `results` in `workspace.panels` so the built-in tabs can restore the selected side panel per space. A layout without this stack can use the palette by itself.

## Built from

- `main.js` supplies the button (`props().button`), side panel and palette dialog. It uses `readTextFile` with `watchFolder` on the mod's data directory. A failed watch retries after five seconds. Each view cancels pending tasks on close. Only opaque read IDs and panel registration go into shared state.
- `results.js` resolves the active tab from `spaces()`, `panes()` and `terminals()`. The nearest pane on the same machine wins. The source actions call `pane.focus` or `terminal.peek`. The button uses `layout.select`, `layout.show` and `layout.hide`.
- `feed.js` validates the local file. `artifacts.js` extracts and deduplicates links and file paths once per file change. `TextView.markdown` uses selectable text, disables raw HTML and routes clicks through the same list of validated destinations. The icons ship with the mod.
- `hook/results.py` requires Python 3.9+ on macOS or Linux. A synchronous Stop handler receives the message over standard input. A lock serializes updates and atomic replacement prevents partial reads. A repeated event for the same turn updates one entry. Errors never request a continuation.

## Compatibility

Existing `result.title`, `result.link` and optional `result.at` labels keep working without a connector, including on remote terminals. These rows have no unread badge. The last manual result remains until replaced, cleared or removed with its terminal. Labels are visible to other users of that Core. Keep private details out of them.

## Watch out

- Use `codex --no-daemon` in Herdr. The handler requires a local `HC_TERMINAL_ID` and a matching foreground ancestor. The view also verifies the terminal creation time. Never use a matching directory as proof of ownership.
- Helpers started in their own Herdr terminals can contribute replies. A captured helper that disappears can fall back to its recorded adopted parent. An address that has been reused, moved to another tab or become ambiguous cannot use this fallback. The mod does not collect internal model subagent messages separately.
- A Stop payload over 2 MiB is skipped. The file stays under 900 KiB, below the host's 1 MiB read limit. The newest 10 replies per terminal and 100 total compete for that space. Replies over 48 KiB carry a truncation notice. A reply shows up to 16 unique destinations.
- `status` checks the local definition only. Check actual trust through Codex `/hooks`. If Python or `hc` moved, reconnect from the installed script and review the new command. Automatic capture does not backfill old sessions.

## Verify

```sh
herdr-app check "${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/agent-results"
herdr-app status
```

- Run `npm test` from the checkout. The tests use isolated settings. No additional packages are needed.
- Have an agent respond normally in a new connected Herdr terminal. Check that the timestamp, source and final text appear without any publishing command. Repeat with a text-only reply. The previous turn should still be there.
- Open a second tab in the same folder and make sure the first tab's answers stay hidden. Check a temporary helper and the source button. Verify both the panel and palette dialog.
- Compare **All** with **Artifacts**. Expand and copy one reply. Mark the filtered list read. Any unread text-only reply should still count. Check that a file path only copies and a URL opens only on an explicit click.
- The native checks used Herdr 0.1.21 and herdr-core 0.1.23 on macOS with Codex CLI 0.180.0. The optional Claude Code adapter was tested with sample payloads.

## Remove

Disconnect each enabled client using the [installed handler](README.md#disconnect-or-clear-history) before removing the mod. Clear local history separately if requested. Switch the side panel to Files or Changes, then remove only `results-button` and `results` from the custom layout. If using the example layout, return to the previous layout before removing it. Remove the installed `mods/agent-results/` directory. This leaves terminals and manual labels intact.
