[中文](README.md) | English

# gwp-allow

> **Archived and superseded by [gwk](https://github.com/LiJiaHua1024/gwk)**
>
> This repository is no longer maintained. Please migrate to **[LiJiaHua1024/gwk](https://github.com/LiJiaHua1024/gwk)**, a clean-room modular rewrite covering auto-approval, dead-stream/skeleton/hung-renderer recovery, conversation discovery and memory reclamation, sentinel auto-continue, optional LLM supervision, a Material Design 3 Web UI, and a TUI.

`gwp-allow` is a zero-dependency Node.js CLI tool that watches Gemini pages (`gemini.google.com/app`) via the Chrome DevTools Protocol (CDP), automatically clicks enabled Allow / 允许 buttons, and handles Gemini Work choice cards and "take a break" dialogs.

Extracted from GWP (Gemini Work Pilot), it keeps only the auto-click behavior—no message handling, local command execution, or Git integration.

## Behavior

- **Auto-approve**: Finds enabled buttons whose text or `aria-label` is `Allow` or `允许` on matching tabs, clicking the last one when multiple are present.
- **Permission popup (2026-12-17 style)**: For the three-button prompt "Don't allow / 不允许", "Allow once / 允许一次", "Allow for this chat / 在此对话中允许", always prefers "Allow for this chat / 在此对话中允许"; legacy single "Allow / 允许" next; "Allow once / 允许一次" only as a last resort; never clicks "Don't allow / 不允许".
- **Choice cards**: When a card with an enabled `Submit` / `提交` button and at least two options appears, selects the option marked `Recommended` / `推荐` / `默认` (or the first option if unmarked) and submits.
- **Break reminders**: Dismisses "take a break" / "休息一下" modal dialogs that contain only a single `Got it` / `知道了` button. Other multi-button confirmation or decision dialogs are left untouched.
- **Background keep-alive**: Launches the browser with background throttling disabled and overrides `visibilityState` / `hidden` in-page so background tabs keep rendering.
- **Clean exit**: On `Ctrl-C` (`SIGINT`) or `SIGTERM`, removes the injected observer and page script before disconnecting CDP, leaving the browser window and profile intact.
- **Dead-flow detection and auto-reload**: Reloads only the same tab and never sends any message. Reloads when the page looks busy, has no open stream request (`processSession` / `batchexecute`) and the DOM has been still for 3 minutes; when busy with no activity at all for 15 minutes; and when the composer is missing (empty shell after a failed load or network blip) without a login prompt for 90 seconds, at most 3 times per hour with a 5-minute gap. The page script is re-injected after reload, so Allow clicking keeps working. Computer-use task pages (containing `<crust-task>`) are never reloaded by dead-flow detection: their long remote steps have no open stream request, and reloading wipes the page into an empty shell.
- **Auto-discover new conversations (`--discover`, off by default)**: Reads the Gemini sidebar's recent conversation list every 20 seconds; a new conversation within the top 15 recent items opens in this browser so auto-approval handles it too. Old unseen conversations are not opened. To limit memory, 5 conversation tabs is the target cap, but a newly appearing or reopened tab is never closed for 30 minutes, and a page still loading is never closed; only fully loaded auto-opened tabs with no pending approval and 30 minutes of idle time are reclaimed when over the cap.

## Usage

Requires Node.js 22+ and Chrome, Chromium, or Edge.

```bash
git clone https://github.com/LiJiaHua1024/gwp-allow.git
cd gwp-allow
node bin/gwp-allow.mjs
```

On first run, if nothing is listening on port `9222`, the tool launches a browser window using an isolated profile (`~/.gwp-allow/chrome-profile`) and opens `https://gemini.google.com/app`. Sign in to Google once in that window. Everyday Chrome windows do not expose a DevTools port and are not attached to.

Watch a single conversation only:

```bash
node bin/gwp-allow.mjs --url-match "gemini.google.com/app/<conversation-id>"
```

Attach to an already running Chrome (launched with `--remote-debugging-port=9222 --user-data-dir=/path/to/profile`):

```bash
node bin/gwp-allow.mjs --no-launch
```

On Linux servers without a display, the tool tries `xvfb-run` first and falls back to `--headless=new`. Interactive sign-in cannot be done headless; sign in on a desktop machine first, copy the profile directory to the server, and pass it via `--profile`.

## Options & Environment Variables

| Option / Variable | Default | Description |
| --- | --- | --- |
| `--port <port>` | `9222` | Chrome DevTools port |
| `--profile <dir>` | `~/.gwp-allow/chrome-profile` | Browser profile directory |
| `--headless` | off | Launch Chrome in headless mode |
| `--no-launch` | off | Only attach to an existing browser; exit if unreachable |
| `--poll <ms>` | `3000` | Tab scan and status poll interval in ms (min `100`; in-page clicks are triggered by a `MutationObserver` with 100 ms debounce) |
| `--url-match <text>` | `gemini.google.com/app` | URL substring filter for watched tabs |
| `--discover` | off | Discover new conversations from the sidebar and open them here (with default `/app` watching) |
| `--net-stall-ms <ms>` | `180000` | Reload the same tab when busy with no open stream request and a still DOM for this long (`0` disables) |
| `--silent-reload-ms <ms>` | `900000` | Reload the same tab when busy with no activity at all for this long (`0` disables) |
| `--skeleton-reload-ms <ms>` | `90000` | Reload the same tab when the composer is missing (not a login prompt) for this long (`0` disables) |
| `-h`, `--help` / `-v`, `--version` | - | Show help or version |
| `CHROME_PATH` | auto-detected | Path to the Chrome / Chromium / Edge executable |
| `GWP_ALLOW_PROFILE` | `~/.gwp-allow/chrome-profile` | Override the default profile directory |

## Tests

```bash
npm test
```

Runs end-to-end tests against `test/mock.html` with a local headless browser (no requests to `gemini.google.com`), covering English/Chinese buttons, `aria-label`, disabled filtering, delayed rendering, choice cards, break reminders, multi-button decision dialog protection, dead-flow auto-reload, new tabs, `--url-match` filtering, and `SIGINT` cleanup.

## Notes & Limitations

- Selectors are based on Gemini Work DOM observations from late November 2026; UI updates may require updating `src/page-agent.js`.
- Approval requests are clicked without inspecting their contents; use only on trusted tasks.
- End-to-end tests were run on Linux with headless Chrome; Windows and macOS launch paths are implemented but untested in CI.
- Automating the Gemini web UI may conflict with Google's Terms of Service; use at your own risk.

## License

Dual-licensed under [MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE), at your option.
