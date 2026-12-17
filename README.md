English | [中文](README.zh-CN.md)

# gwp-allow

A standalone Node.js tool that clicks the Allow button on Gemini Work (`gemini.google.com/app`). It is extracted from the GWP toolkit and does not use an agent runtime, config file, hooks, repository access, or message handling. It watches Gemini tabs over the Chrome DevTools Protocol.

## Usage

Requires Node.js 22 or newer and Chrome, Chromium, or Edge. There are no npm dependencies.

```bash
git clone <repository-url> gwp-allow
cd gwp-allow
node bin/gwp-allow.mjs
```

The first run starts a dedicated browser profile at `~/.gwp-allow/chrome-profile` and opens Gemini Work. Sign in to Google in that window; the tool does not ask for or store credentials. Keep the process running while using Gemini Work, and press Ctrl-C to stop. The browser and login session stay open.

If Chrome is already running with `--remote-debugging-port=9222`, the tool attaches to it instead of launching a new browser. `--no-launch` disables automatic launch. Options: `--port <port>` (default 9222), `--profile <dir>`, `--headless`, `--poll <ms>` (default 1500), `--url-match <text>` (default `gemini.google.com/app`). Environment variables: `CHROME_PATH`, `GWP_ALLOW_PROFILE`.

On Linux without a display, the tool uses `xvfb-run` when available, otherwise headless Chrome. Signing in to Google normally needs a visible browser or an existing profile. After the package is published to npm, `npx gwp-allow` works the same way.

## What it clicks

It clicks enabled buttons whose text or `aria-label` is `Allow` or `允许`. For a choice card with a `Submit` or `提交` button and at least two options, it selects the option marked `Recommended`, `推荐`, or `默认`, or the first option when none is marked, then submits. It closes the break reminder dialog when that dialog contains `休息一下` or `take a break` and exactly one `知道了` or `Got it` button. Other dialogs and buttons are left alone. The tool does not inspect or filter what it is approving.

The page script is injected with `Page.addScriptToEvaluateOnNewDocument`, so it survives reloads and SPA navigation. It stops acting if the tab URL no longer contains the configured substring. The main process polls tabs and rechecks attached pages. The only saved state is the browser profile, which holds the Google login session.

## Files and tests

`bin/gwp-allow.mjs` is the CLI and tab polling loop. `src/cdp.mjs` is the DevTools Protocol client, `src/chrome.mjs` finds and launches the browser, and `src/page-agent.js` is the injected page script. `test/e2e.mjs` uses `test/mock.html` and headless Chrome.

Run `npm test` to execute the test. Chrome, Chromium, or Edge is required; set `CHROME_PATH` if needed. The test does not contact Gemini or GitHub.

## Limitations

This automates the Gemini web interface, which may conflict with Google's terms of service and may trigger account checks. The selectors come from GWP's records of testing against Gemini Work on 2026-11-28 and 2026-11-29; this repository only tests them against a local mock page. Changes to the Gemini interface can break the tool, in which case the selectors in `src/page-agent.js` need updating. The tool clicks Allow without checking the request, so do not use it where unattended approval is not acceptable. The test was run on Linux with headless Chrome; the macOS and Windows code paths are implemented but were not tested here. Login cookies live in the browser profile and should stay out of version control.

## License

Licensed under the Apache License, Version 2.0 ([LICENSE-APACHE](LICENSE-APACHE)) or the MIT license ([LICENSE-MIT](LICENSE-MIT)), at your option.
