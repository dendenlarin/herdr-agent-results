# Agent Results

Show the latest published link or file path from each terminal in the active Herdr tab. A helper without its own pane belongs to its nearest ancestor with a pane on the same machine.

![Agent Results in the right panel](preview.png)

## Install or upgrade

1. Read the installed `AGENTS.md` in the Herdr app home. Honor `$HERDR_APP_HOME`, defaulting to `~/.config/herdr-app`. Check the active layout with `herdr-app status`.
2. Back up any existing mod folder and the custom layout you will edit. Copy the contents of `mods/agent-results/` into `mods/agent-results/` under the app home. Write `mod.json` first, then `results.js` and the SVGs, then `main.js`. The app generates type declarations and editor files.
3. For the command palette alone, this completes installation. **Agent Results** toggles the dialog and Esc closes it. Keep the existing key bindings. No hooks, package installation, background process or change to the user's agent configuration is needed.
4. For a permanent button beside Files and Changes, follow [Side panel](#side-panel). Verify the result in Herdr.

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

## Instructions for an agent

Use the main deliverable for the requested task. A report, a pull request and a preview are all useful results. Keep intermediate messages in the chat.

- Verify your own terminal first with `hc get "$HC_TERMINAL_ID"`. Compare the foreground folder and program to your actual process. A shared server can inherit another terminal's ID. Use `codex --no-daemon` for Codex in Herdr. Skip publication if ownership is uncertain.
- Send one `hc label` command with the actual title and destination together. Use arguments or shell variables with proper quoting. Never evaluate text supplied by an agent as a shell expression.
- For a short-lived helper, report the deliverable to its parent so the parent can publish it in its own longer-lived terminal. A helper should never overwrite another terminal's labels.
- Send a normal final reply too. Publishing only annotates the terminal.

```sh
title='Checkout report'
destination="$HOME/orbit/reports/checkout.md"
hc label "$HC_TERMINAL_ID" "result.title=$title" "result.link=$destination" "result.at=$(date +%s)"
```

Use a short, single-line title. The destination can be an absolute HTTP(S) URL with a host, an absolute POSIX or Windows path, or a path starting with `~/`. Web addresses use ASCII hostnames or IP literals, with optional ports. Encode spaces in URLs. Use the actual path for a file. Remote paths are copied as text. User information in web addresses, unsupported schemes, relative paths and control characters are rejected. Labels are visible to other clients of that Core. Omit signed URLs, secrets and private information.

Every publication replaces the previous pair for that terminal. `result.at` is optional Unix time in seconds. Clear the three labels for a new task with `hc label "$HC_TERMINAL_ID" result.title= result.link= result.at=`. If you omit the timestamp when replacing a dated result, clear its old value with `result.at=` in the same command.

## Verify

```sh
herdr-app check "${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/agent-results"
herdr-app status
```

- Open **Agent Results** from the palette. The empty view includes **Copy instructions**.
- In a disposable pane, publish a test destination, then replace it. The list should have one row for that terminal. Click the copy icon and verify the full text. A URL opens only on an explicit click. File paths only copy.
- Check that another tab hides the result and switching back restores it. A helper's address should peek at its live terminal. A pane address should focus its exact pane. Unrelated or ambiguous terminals stay hidden.
- If the button is installed, check its count, toggle it, then open Files and Changes. Check `herdr-app status` for errors. Keep the user's shortcuts and original selection.
- Run `npm test` from the repository root for the automated checks. The host checks and sample recording used Herdr 0.1.21 and herdr-core 0.1.23 on macOS, with a second local Core for remote addressing.

## Remove

Switch the side panel to Files or Changes first. Remove only `results-button` and `results` from your custom layout. If using the example layout, switch back to your previous layout before removing the example. Remove the `mods/agent-results/` folder. This leaves terminals and labels intact. Clear labels separately on terminals you own if desired.
