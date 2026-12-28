<div align="center">

<img src=".github/logo.svg" alt="" width="80">

# Agent Results for Herdr

**Previews, pull requests and reports in one place.**

[![Herdr mod](https://img.shields.io/badge/Herdr-mod-5b7cfa)](https://herdr.dev/mods)
[![MIT](https://img.shields.io/badge/license-MIT-lightgrey)](LICENSE)

<img src="preview.gif" alt="Three agents publish results in the Checkout tab. Opening Results shows the preview, pull request and test report. The copy button copies the pull request URL." width="840">

[Static preview](preview.png)

</div>

You come back to a long-running task. The frontend agent deployed a preview, a helper opened a pull request and another saved a test report. Open **Results** in [Herdr](https://herdr.dev) to find all three without scrolling back through their chats.

Each agent explicitly publishes one result at a time. The list follows the active tab and includes its background helpers. It works with any program that can call `hc label`.

## Install

Ask an agent in Herdr to install the mod.

```text
Read the AGENTS.md in my Herdr app home. Install
https://github.com/dendenlarin/herdr-agent-results using RECIPE.md.
Add Results beside Files and Changes. Keep my other panels and shortcuts.
```

Prefer a floating list? Install only the mod folder, then choose **Agent Results** in the command palette. This works with the stock layout.

<details>
<summary>Install by hand</summary>

From a checkout of this repository, copy `mods/agent-results/` into the app home's `mods/` directory. Back up any existing version first. On a running app, write `mod.json` before `main.js` so Herdr leaves the layout alone.

```sh
app="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
dest="$app/mods/agent-results"
mkdir -p "$dest"
cp mods/agent-results/mod.json "$dest/"
cp mods/agent-results/*.svg mods/agent-results/results.js "$dest/"
cp mods/agent-results/main.js "$dest/"
herdr-app check "$dest"
herdr-app status
```

For a side panel, see the [two changes to a custom layout](RECIPE.md#side-panel). The [example layout](examples/main-results.json) includes a Results button for the stock tab bar.

</details>

## Publish a result

Open **Results** and click **Copy instructions**. Paste them into an agent’s chat with your task. If you already have results, use **?** to see the instructions again.

You can also publish from a shell in a Herdr pane. Check the terminal's address and foreground folder with `hc get "$HC_TERMINAL_ID"` first. Use a URL or an absolute path for the destination.

```sh
hc label "$HC_TERMINAL_ID" \
  "result.title=Checkout preview" \
  "result.link=https://preview.example.com/checkout" \
  "result.at=$(date +%s)"
```

Run it again to replace that terminal's previous result. The optional time is in Unix seconds. Dated results appear newest first. For a report, use a link such as `result.link=~/orbit/reports/checkout.md`. Clear a previous result when starting an unrelated task.

```sh
hc label "$HC_TERMINAL_ID" result.title= result.link= result.at=
```

## Use the list

| Action | What happens |
| --- | --- |
| Click a web link or its title | Open the HTTP or HTTPS destination in your browser. |
| Click a file path or its title | Copy the path as written, including a remote path. |
| Click the copy icon | Copy the full destination without switching focus. |
| Click a terminal ID | Focus its pane or peek at a live background helper. |
| Switch tabs | See the results attached to that tab. Local `t1` and remote `vps/t1` stay distinct. |

**Result lifetime.** Results live in Herdr Core terminal labels. Removing a terminal removes its result. For a temporary helper such as an `hc run --rm` job, have the parent agent publish the chosen link in its own terminal before the helper disappears. This replaces the parent's previous result.

**Privacy.** Anyone with access to a terminal's labels can read its title and destination. Keep secrets and signed URLs out of labels. The mod reads Herdr's terminal, pane and space metadata. It never reads chat transcripts or terminal scrollback, fetches previews, executes file paths or installs agent hooks.

## Development

Run `npm test` with Node.js 20 or newer. The dependency-free tests exercise tab selection, local and remote addresses, destination validation and the view's click handlers. Checked with Herdr 0.1.21 and herdr-core 0.1.23 on macOS.

See [RECIPE.md](RECIPE.md) for setup, agent instructions, verification and removal. The demo uses sample projects in a separate Herdr window. The zoom and pointer highlights were added to the recording.

[MIT license](LICENSE) · [Example layout license](examples/LICENSE) · [Third-party notices](THIRD-PARTY-NOTICES)
