<div align="center">

<img src=".github/logo.svg" alt="" width="80">

# Agent Results for Herdr

**Read final replies from your agents without scrolling through their terminals.**

[![Herdr mod](https://img.shields.io/badge/Herdr-mod-5b7cfa)](https://herdr.dev/mods)
[![MIT](https://img.shields.io/badge/license-MIT-lightgrey)](LICENSE)

<img src="preview.gif" alt="Four replies arrive in the Checkout tab. Expand an answer and switch to Artifacts to copy a pull request URL." width="840">

[Static preview](preview.png)

</div>

Open **Results** in [Herdr](https://herdr.dev) when several agents are working on the same task. The newest answer appears first. Expand a reply to read the details, copy a report path or jump back to the terminal that wrote it.

Connect your agent once. Each final response arrives automatically, including plain text, questions and reports of failed work. The panel skips progress updates, prompts and terminal logs.

| Control | What it does |
| --- | --- |
| **All** | Show replies from the active tab and its Herdr helpers. |
| **Artifacts** | Keep only replies with a recognized link or file path. |
| **Full reply** | Expand selectable Markdown. The copy icon in the header copies the saved reply. |
| **Unread dot** | Expanding, copying or following a result marks it read. The checkmark in the panel header marks only the current list. |
| **Terminal ID** | Focus the source pane or peek at a live helper. |
| **Link or file** | Open an HTTP(S) URL on click or copy a file path. The smaller copy icon beside a link copies the URL. |

## Install

Ask an agent in Herdr to install the mod. This example connects Codex.

```text
Read the AGENTS.md in my Herdr app home. Install
https://github.com/dendenlarin/herdr-agent-results using RECIPE.md.
Add Results beside Files and Changes. Keep my other panels and shortcuts.
Connect only Codex for automatic replies. Leave hook trust for me to review.
```

<details>
<summary>Install the panel by hand</summary>

Run these commands from a checkout of this repository. Back up any existing version first. The command palette entry **Agent Results** works with the stock layout.

```sh
app="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
dest="$app/mods/agent-results"
mkdir -p "$dest/hook"
cp mods/agent-results/mod.json "$dest/"
cp mods/agent-results/*.svg mods/agent-results/results.js "$dest/"
cp mods/agent-results/artifacts.js mods/agent-results/feed.js "$dest/"
cp mods/agent-results/hook/results.py "$dest/hook/"
cp mods/agent-results/main.js "$dest/"
herdr-app check "$dest"
herdr-app status
```

For the side panel, see the [two changes to a custom layout](RECIPE.md#side-panel) and [example layout](examples/main-results.json). Upgrading an existing Results panel requires no layout changes.

</details>

## Automatic replies

Use macOS or Linux with Python 3.9+, `hc` and an agent version that includes `last_assistant_message` in its `Stop` event. Review [the local handler](mods/agent-results/hook/results.py) before enabling it. Run the **installed** copy, which keeps data under the Herdr app home.

```sh
hook="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/agent-results/hook/results.py"
python3 -I -B "$hook" connect codex
```

Start a new `codex --no-daemon` session in Herdr. In **Review hooks** or `/hooks`, inspect **Stop** and trust only the entry ending in `results.py capture codex …/hc`. Codex skips untrusted hooks. Ask for a normal reply, then open **Results**. No agent instructions or extra model calls are required.

<details>
<summary>Optional Claude Code setup</summary>

Use this command only if you want to collect Claude Code replies too. Start a new Claude Code session afterward.

```sh
hook="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/agent-results/hook/results.py"
python3 -I -B "$hook" connect claude
```

Claude Code support has been checked with sample events. Live capture was verified with Codex CLI 0.180.0.

</details>

Setup adds one command to the selected client's user-level hooks. It backs up an existing file before editing it. See [Codex hooks](https://learn.chatgpt.com/docs/hooks#stop) and [Claude Code hooks](https://code.claude.com/docs/en/hooks#stop) for the event contracts.

### Privacy and limits

- The handler runs on `Stop`. It saves a reply only for a local Herdr terminal whose foreground process is an ancestor of the handler. A shared daemon, a missing message or an ambiguous terminal can prevent capture. Earlier chats are never imported.
- Replies may contain private information. The local file `data/agent-results/feed.json` under the app home is readable only by its owner. It contains reply text and source metadata. The mod never writes replies to terminal labels, reads transcripts, sends data to a service or fetches link previews.
- History keeps the latest 10 replies per terminal, up to 100 total and 900 KiB across all tabs. Each reply is limited to 48 KiB. A removed helper's reply stays visible while its recorded parent pane exists. Automatic capture covers local Herdr terminals. Existing [manual results](RECIPE.md#compatibility) still work on connected machines.
- The panel recognizes up to 16 distinct destinations per reply. Use Markdown or inline code for paths with spaces and relative report filenames. Paths only copy. The panel does not check whether files exist or whether a linked pull request has merged.

### Disconnect or clear history

```sh
hook="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/agent-results/hook/results.py"
python3 -I -B "$hook" status codex
python3 -I -B "$hook" disconnect codex
```

Use `claude` in place of `codex` for the optional integration. Disconnecting preserves saved answers. Run `python3 -I -B "$hook" clear` to delete the local reply history for **all tabs**. See [removal instructions](RECIPE.md#remove) before deleting the mod.

## Development

Run `npm test` with Node.js 20+ and Python 3.9+ on macOS or Linux. Tests use built-in libraries and isolated settings. The demo uses sample answers and simulated actions in a separate Herdr window. Zoom and click highlights were added to the recording.

[Recipe and verification](RECIPE.md) · [MIT license](LICENSE) · [Example layout license](examples/LICENSE) · [Third-party notices](THIRD-PARTY-NOTICES)
