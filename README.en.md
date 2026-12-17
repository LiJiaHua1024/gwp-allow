[中文](README.md) | English

# gwp-allow

A standalone Node.js tool that watches Gemini pages (`gemini.google.com/app`) in Chrome and clicks enabled Allow / 允许 buttons when they appear. It also handles Gemini Work choice cards and the "take a break" reminder.

It was extracted from the GWP (Gemini Work Pilot) toolkit and keeps only the auto-allow behavior. It does not need an agent runtime, a config file, hooks, Git repository access, or message handling.

## Requirements

Node.js 22 or newer and Chrome, Chromium, or Edge. There are no npm dependencies. The tool controls the browser over the Chrome DevTools Protocol on port 9222 by default.

## Getting started

```bash
git clone https://github.com/LiJiaHua1024/gwp-allow.git
cd gwp-allow
node bin/gwp-allow.mjs
```

On the first run, if no Chrome is listening on port 9222, the tool launches a browser with a separate profile at `~/.gwp-allow/chrome-profile` and opens https://gemini.google.com/app. On a normal desktop you will see the new window. On a machine without a display, such as a Linux server reached over SSH, the browser may run headless and cannot be used to sign in interactively.

Sign in to Google in that window (the tool never asks for or stores your password), open a Gemini conversation, and start a task. Leave the terminal running. When an approval card appears, the button is clicked automatically and the terminal prints `approved ...`. Press Ctrl-C to stop. On exit the tool removes the in-page scripts and stops clicking; the browser window and login session stay open for later runs.

If you already have a normal Chrome window open, the tool does not take it over. A normal Chrome has no DevTools port open, so the tool launches its own window with a separate profile. You need to sign in once in that window.

## Default behavior

With default options the tool watches every tab in the browser it is using (either the window it launched or the existing Chrome on port 9222) whose URL contains `gemini.google.com/app`. This includes the new-chat page at `/app`, conversation pages at `/app/<conversation-id>`, and tabs opened after startup.

For each watched tab it clicks enabled buttons whose text or `aria-label` is "Allow" or "允许". When several approval buttons are present, it clicks the last one in the page.

When a choice card appears (a "Submit"/"提交" button inside a section mentioning 选择, 方案, 选项, choose, or option, with at least two options), it selects the option marked 推荐 / Recommended / 默认, or the first option if none is marked, then submits.

When the "休息一下" / "take a break" reminder dialog appears with exactly one acknowledgement button labelled "知道了" or "Got it", it clicks that button. It does not click other dialogs or buttons. It does not inspect the approval request; any enabled Allow/允许 approval button is clicked.

It does not send messages, read or process replies, run local commands, access Git/GitHub, or install hooks. The injected page script stays active across reloads and in-page navigation. If a tab navigates away from the watched URL, the script stops clicking.

The tool does not create tasks or send messages for you. If the page has no enabled Allow/允许 button, nothing happens, which is expected. Wait until a Gemini approval card appears. In the terminal, `attached ...` means a tab is being watched, and `approved ...` means an Allow button was clicked once.

## Watching only one conversation

By default all `/app` tabs are watched. To watch one conversation, pass part of its URL with `--url-match`:

```bash
node bin/gwp-allow.mjs --url-match "gemini.google.com/app/<conversation-id>"
```

Copy `<conversation-id>` from the conversation URL in the browser. For `https://gemini.google.com/app/abc123`, use `--url-match "gemini.google.com/app/abc123"`. The option is a URL substring match. When set to a specific id, other conversation tabs and the new-chat page are not attached and not clicked; tabs opened later whose URL contains the substring are still watched.

Only one substring is supported, not a list of ids. To handle several specific conversations, use the default and keep only the conversation tabs you want processed open, or close the other Gemini tabs. Another option is to use a URL prefix shared by those conversations.

## Using an existing Chrome

If Chrome is already listening with DevTools on port 9222, the tool attaches to it instead of launching a browser. To start Chrome that way manually:

```bash
google-chrome --remote-debugging-port=9222 --user-data-dir=/path/to/profile
```

If no Chrome is listening and you do not want the tool to launch one, use `--no-launch`; it exits with an error instead.

## Options

- `--port <port>`: Chrome DevTools port. Default `9222`.
- `--profile <dir>`: directory for the separate Chrome profile. Default `~/.gwp-allow/chrome-profile`.
- `--headless`: launch Chrome headless. Signing in interactively needs an already signed-in profile.
- `--no-launch`: only attach to an existing Chrome; never launch one.
- `--poll <ms>`: interval for scanning tabs and status. Default `3000` milliseconds. Approval clicks are triggered by the in-page observer; polling is for discovering tabs and updating state.
- `--url-match <text>`: substring of the tab URL to watch. Default `gemini.google.com/app`.
- `--help` / `-h`: show help. `--version` / `-v`: show version.

Environment variables: `CHROME_PATH` sets the browser executable; `GWP_ALLOW_PROFILE` sets the default profile directory. Use them if the browser is not in a standard location.

## Troubleshooting

If the terminal prints `attached ...` but no clicks happen, the tab is being watched. If the page asks for login, the terminal usually prints `login required` and you need to sign in to Google in the browser window opened by the tool. If you are signed in, the page may not have an enabled Allow / 允许 button yet. The tool does not send messages or start Gemini tasks; open a Gemini Work conversation and trigger an action that needs approval.

If you are signed in in your everyday Chrome and are asked to sign in again in another window, that is because a normal Chrome does not expose a DevTools port. To use an existing browser session, start Chrome with `--remote-debugging-port=9222 --user-data-dir=...` and run the tool with `--no-launch`. A new profile still needs to sign in once.

On a server without a visible desktop the tool tries `xvfb-run` first and falls back to headless Chrome. Neither has a visible window, so initial Google sign-in cannot be completed there. Sign in on a desktop browser, copy that profile directory to the server, and pass it with `--profile`, or run the tool in a desktop session. A failed sign-in there is expected, not a tool failure.

If Gemini stops being clicked after a UI update, the selectors may no longer match. Update the click logic in `src/page-agent.js` and run the test again. Do not assume the selectors will keep working indefinitely.

Pressing Ctrl-C stops clicking. The tool removes the in-page scripts, disconnects, and leaves the browser window and login session open. The next run injects the scripts again.

If you set `--url-match` to a specific conversation id and a new conversation does not react, that is expected because its URL does not contain that id. Use the default value to watch all conversations.

## Performance

By default every matching `/app` tab is watched. With one or two Gemini conversations the overhead is small. With dozens of long conversations open, each tab has a connection and an in-page observer, and background tabs are made to appear visible so Gemini keeps rendering. CPU use grows with the number of watched tabs. Use the tool's own profile (the default), close Gemini tabs you do not need, or use `--url-match` to watch only the conversation you need.

After page changes the in-page checks run at most once every 100 milliseconds. Idle pages are checked by the default every-3-second poll. Raising `--poll` reduces idle polling further; clicks are still triggered immediately by the in-page observer.

## Implementation

`bin/gwp-allow.mjs` is the CLI, tab discovery, and polling loop. `src/cdp.mjs` is a Chrome DevTools Protocol client using Node built-ins only. `src/chrome.mjs` finds and launches the browser. `src/page-agent.js` is the injected page script for clicking, observing changes, and cleanup.

The page script is installed with `Page.addScriptToEvaluateOnNewDocument`, so it stays active across reloads and in-page route changes; only one script instance exists per page. On Ctrl-C or SIGTERM the tool calls the script's cleanup function and removes the injection registration. The script clicks only while the page URL still contains the `--url-match` substring.

## Tests

```bash
npm test
```

The test uses the local mock page `test/mock.html` and a real headless Chrome. It does not contact Gemini or GitHub. Chrome, Chromium, or Edge must be installed; set `CHROME_PATH` if needed. It covers English and Chinese Allow buttons, aria-label-only buttons, disabled buttons, buttons that appear later, choice cards, the break reminder, real decision dialogs, new tabs, non-matching tabs, Ctrl-C cleanup, and `--url-match`.

## Limitations and risks

- This tool automates the Gemini web interface. Such automation may conflict with Google's terms of service and may trigger additional account checks or verification. Use at your own risk.
- The selectors are based on GWP's records from testing Gemini Work on 2026-11-28 and 2026-11-29. This repository only tests them against a local mock page, not continuously against the live Gemini site. Changes to the Gemini interface can break the tool.
- The tool clicks Allow / 允许 without checking the request content. Use it only with accounts and tasks you trust, and not where unattended approval is unacceptable.
- The end-to-end test runs on Linux with headless Chrome. The macOS and Windows paths are implemented but were not tested in that environment.
- The browser profile contains the Google login session. It is sensitive; do not commit it or share it.
- The tool does not bypass Google sign-in, captchas, account checks, or permission limits.

## License

Licensed under the Apache License, Version 2.0 ([LICENSE-APACHE](LICENSE-APACHE)) or the MIT license ([LICENSE-MIT](LICENSE-MIT)), at your option.
