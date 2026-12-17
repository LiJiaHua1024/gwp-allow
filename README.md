# gwp-allow

Standalone **auto-allow** tool for [Gemini Work](https://gemini.google.com/app), extracted from the GWP (Gemini Work Pilot) toolkit.
If all you need is someone to keep clicking **Allow** on Gemini's approval cards, this repository is enough — no agent, no config, no hooks, no repository access, no message sending.

## Features

- Launches a dedicated Chrome/Chromium profile (or attaches to your own Chrome debugging port) and opens Gemini Work.
- Watches every `gemini.google.com/app` tab over the Chrome DevTools Protocol, including tabs opened later.
- Clicks **Allow / 允许** on approval cards (button text or `aria-label`, enabled buttons only).
- If a choice card appears ("请选择推进方案 1/2/3 + 提交"), selects the option marked 推荐 / Recommended / 默认 (otherwise the first one) and submits it.
- Dismisses Gemini's "take a break / 休息一下" modal when it has only the acknowledgement button.
- Never sends messages, processes answers, runs local commands, touches git/GitHub, or installs hooks. The only persistent state is the Chrome profile (login session).

## Requirements

- Node.js **22 or newer** (uses the built-in `fetch` and `WebSocket`; zero npm dependencies).
- Chrome, Chromium, or Edge. Set `CHROME_PATH` if it is not detected automatically.

## Quick start

```bash
git clone <repository-url> gwp-allow
cd gwp-allow
node bin/gwp-allow.mjs
```

Or, once published to npm:

```bash
npx gwp-allow
```

On first run it launches a dedicated browser with the profile `~/.gwp-allow/chrome-profile` and opens [gemini.google.com/app](https://gemini.google.com/app). Log in to Google in that window (the tool never asks for or stores your password) and start a Gemini Work task. Leave the terminal running; press Ctrl-C to stop the watcher — the browser window and login stay open.

### Reusing your own Chrome

If Chrome is already running with a DevTools port on 9222 (for example `google-chrome --remote-debugging-port=9222 --user-data-dir=/path/to/profile`), `gwp-allow` attaches to it instead of launching a new browser. Use `--no-launch` to require attaching only.

On a headless Linux box without `DISPLAY`, `gwp-allow` uses `xvfb-run` if available, otherwise it falls back to headless Chrome. Interactive Google login usually needs a visible browser or a profile copied from one.

## Options

| Option | Description |
| --- | --- |
| `--port <port>` | Chrome DevTools port (default `9222`). |
| `--profile <dir>` | Chrome profile directory (default `~/.gwp-allow/chrome-profile`). |
| `--headless` | Launch Chrome in headless mode. |
| `--no-launch` | Only attach to Chrome already listening on `--port`. |
| `--poll <ms>` | Poll interval in milliseconds (default `1500`). |
| `--url-match <text>` | URL substring of tabs to watch (default `gemini.google.com/app`). |
| `-h, --help` | Show help. |
| `-v, --version` | Show version. |

Environment variables: `CHROME_PATH`, `GWP_ALLOW_PROFILE`.

## What it will and won't click

- **Allow buttons**: `允许` / `Allow`, enabled, matched by text or `aria-label`; clicks the newest pending one.
- **Choice cards**: a `提交` / `Submit` button inside a container that mentions 选择 / 方案 / 选项 / choose / option and contains at least two `role=radio` / `role=option` / `mat-radio-button` items.
- **Break reminder**: a dialog mentioning 休息一下 / take a break with exactly one acknowledgement button labelled `知道了` / `Got it`.
- Anything else (delete confirmations, errors, permission dialogs, model pickers, …) is left alone. It does **not** inspect or filter what it is approving: when Gemini asks for an approval, it clicks Allow. Only run it on tasks and accounts you trust.

## How it works

| Path | Role |
| --- | --- |
| `bin/gwp-allow.mjs` | CLI, tab discovery, polling loop, logging. |
| `src/cdp.mjs` | Minimal Chrome DevTools Protocol client (Node built-ins only). |
| `src/chrome.mjs` | Locate and launch Chrome with a dedicated profile and debugging port. |
| `src/page-agent.js` | Injected page script: Allow buttons, choice cards, break reminder. |
| `test/e2e.mjs`, `test/mock.html` | End-to-end test with a local mock page and real headless Chrome. |

The page script is injected through `Page.addScriptToEvaluateOnNewDocument`, so it survives reloads and SPA navigation. It is gated by the watched URL substring: a tab that navigates elsewhere stops being clicked. The parent process polls tabs and re-checks each page; a `MutationObserver` inside the page clicks as soon as approval cards appear.

## Testing

```bash
npm test
```

Requires Chrome/Chromium (set `CHROME_PATH` if needed). The test does not touch Gemini or GitHub.

## Known limitations and risks

- This automates the Gemini web UI. That may conflict with Google's terms or trigger account checks; use at your own risk, preferably with an account you are comfortable automating.
- The DOM selectors were carried over from GWP's real-page notes (verified against Gemini Work on 2026-11-28/29) and are covered here by a mock-page test, not continuously verified against the live site. Gemini UI changes can break it; adjust the selectors in `src/page-agent.js`.
- It clicks Allow without knowing what it is approving; do not use it where unattended approvals are unacceptable.
- The end-to-end test was run on Linux with headless Chrome. macOS and Windows code paths exist but were not exercised here.
- Login cookies live only in your Chrome profile; never commit that directory.

## License

Licensed under either of Apache License, Version 2.0 ([LICENSE-APACHE](LICENSE-APACHE)) or the MIT license ([LICENSE-MIT](LICENSE-MIT)) at your option.
