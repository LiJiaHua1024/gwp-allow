#!/usr/bin/env node
// gwp-allow：自动点击 Gemini Work 页面（gemini.google.com/app）上的「允许 / Allow」。
// 依赖 Node >= 22（自带 fetch 与 WebSocket）和本机 Chrome / Chromium / Edge。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listTargets, connect, sleep } from "../src/cdp.mjs";
import { findChrome, launchBrowser } from "../src/chrome.mjs";

const PKG = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const PAGE_AGENT_TEMPLATE = fs.readFileSync(new URL("../src/page-agent.js", import.meta.url), "utf8");
const GEMINI_URL = "https://gemini.google.com/app";

const HELP = `gwp-allow ${PKG.version}: auto-click Allow on Gemini Work (${GEMINI_URL})

Usage:
  gwp-allow [options]

Options:
  --port <port>        Chrome DevTools port (default: 9222)
  --profile <dir>      Chrome profile directory (default: ~/.gwp-allow/chrome-profile)
  --headless           Launch Chrome headless (cannot log in interactively)
  --no-launch          Only attach to Chrome already listening on --port
  --poll <ms>          Poll interval in milliseconds (default: 3000)
  --url-match <text>   URL substring of tabs to watch (default: gemini.google.com/app).
                       One conversation only: --url-match "gemini.google.com/app/<id>"
  -h, --help           Show this help
  -v, --version        Show version

Environment:
  CHROME_PATH          Path to Chrome / Chromium / Edge binary
  GWP_ALLOW_PROFILE    Default profile directory
`;

function die(msg) {
  console.error(msg);
  process.exit(1);
}

const nodeMajor = Number(process.versions.node.split(".")[0]);
if (!Number.isInteger(nodeMajor) || nodeMajor < 22) die(`Node.js 22 or newer is required (found ${process.versions.node})`);

function parseArgs(argv) {
  const opts = {
    port: 9222,
    profile: process.env.GWP_ALLOW_PROFILE || path.join(os.homedir(), ".gwp-allow", "chrome-profile"),
    pollMs: 3000,
    headless: false,
    launch: true,
    urlMatch: "gemini.google.com/app",
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) die(`missing value for ${a}`);
      return v;
    };
    switch (a) {
      case "-h": case "--help": console.log(HELP); process.exit(0);
      case "-v": case "--version": console.log(PKG.version); process.exit(0);
      case "--port": {
        const n = Number(val());
        if (!Number.isInteger(n) || n < 1 || n > 65535) die("--port must be an integer between 1 and 65535");
        opts.port = n;
        break;
      }
      case "--profile": opts.profile = path.resolve(val()); break;
      case "--poll": {
        const n = Number(val());
        if (!Number.isFinite(n) || n < 100) die("--poll must be at least 100 ms");
        opts.pollMs = n;
        break;
      }
      case "--url-match": {
        const v = val();
        if (!v) die("--url-match must not be empty");
        opts.urlMatch = v;
        break;
      }
      case "--headless": opts.headless = true; break;
      case "--no-launch": opts.launch = false; break;
      default: die(`unknown option: ${a}\n\n${HELP}`);
    }
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
const pageAgent = PAGE_AGENT_TEMPLATE.replace("/*MATCH*/null", JSON.stringify(opts.urlMatch));
if (pageAgent === PAGE_AGENT_TEMPLATE) die("internal error: page agent template placeholder missing");

const log = (...a) => console.log(new Date().toISOString(), ...a);
const matches = (url) => typeof url === "string" && url.includes(opts.urlMatch);
const pages = new Map(); // targetId -> page
const attaching = new Set();
let scanning = false;
let stopping = false;
let launchedHeadless = false;
let downSince = 0;
let lastDownLog = 0;
let hintedNoTabs = false;

async function attach(target) {
  const s = await connect(target.webSocketDebuggerUrl);
  let scriptId = null;
  try {
    await s.send("Page.enable");
    await s.send("Runtime.enable");
    const script = await s.send("Page.addScriptToEvaluateOnNewDocument", { source: pageAgent });
    scriptId = script?.identifier || null;
    await s.eval(pageAgent + ";1");
  } catch (e) {
    s.close();
    throw e;
  }
  if (stopping) { s.close(); return; }
  const page = { id: target.id, s, scriptId, url: target.url, approved: 0, choices: 0, breaks: 0, loginWarned: false, ticking: false, lastError: null };
  pages.set(target.id, page);
  log(`attached ${target.id} ${target.url}`);
}

async function scan() {
  if (scanning || stopping) return;
  scanning = true;
  try {
    const targets = await listTargets(opts.port);
    downSince = 0;
    const live = new Set(targets.map((t) => t.id));
    for (const [id, p] of pages) {
      if (!live.has(id) || p.s.closed) { p.s.close(); pages.delete(id); log(`detached ${id}`); }
    }
    const matching = targets.filter((t) => matches(t.url));
    if (!matching.length && pages.size === 0 && !hintedNoTabs) {
      hintedNoTabs = true;
      log(`no matching tabs yet; open ${GEMINI_URL} (log in to Google there if asked)`);
    }
    if (matching.length) hintedNoTabs = false;
    for (const t of matching) {
      if (stopping) break;
      if (pages.has(t.id) || attaching.has(t.id)) continue;
      attaching.add(t.id);
      attach(t).catch((e) => log(`attach ${t.id} failed: ${e.message}`)).finally(() => attaching.delete(t.id));
    }
  } catch (e) {
    if (downSince === 0) downSince = Date.now();
    if (Date.now() - downSince > 5000 && Date.now() - lastDownLog > 30000) {
      lastDownLog = Date.now();
      log(`cannot reach CDP :${opts.port} (${e.message})`);
    }
  } finally {
    scanning = false;
  }
}

async function tick(page) {
  if (page.ticking || stopping) return;
  page.ticking = true;
  try {
    const raw = await page.s.eval("window.__gwp && window.__gwp.poll ? JSON.stringify(window.__gwp.poll()) : null");
    if (!raw) {
      await page.s.eval(pageAgent + ";1");
      page.lastError = null;
      return;
    }
    const snap = JSON.parse(raw);
    page.lastError = null;
    if (snap.approved > page.approved) {
      log(`approved ${snap.approved - page.approved} (total ${snap.approved}) on ${page.id}`);
      page.approved = snap.approved;
    }
    if (snap.choices > page.choices) {
      log(`selected choice "${snap.lastChoice}" on ${page.id}`);
      page.choices = snap.choices;
    }
    if (snap.breaksDismissed > page.breaks) {
      log(`dismissed break reminder on ${page.id}`);
      page.breaks = snap.breaksDismissed;
    }
    if (snap.loginLost && !page.loginWarned) {
      page.loginWarned = true;
      const hint = launchedHeadless ? " (this browser is headless and has no visible window; use a desktop session or a signed-in profile)" : "";
      log(`login required on ${page.id}; sign in to Google in the browser window${hint}`);
    }
    if (!snap.loginLost) page.loginWarned = false;
  } catch (e) {
    if (page.lastError !== e.message) { page.lastError = e.message; log(`tick ${page.id}: ${e.message}`); }
  } finally {
    page.ticking = false;
  }
}

async function shutdown(code = 0) {
  if (stopping) { process.exit(code); return; }
  stopping = true;
  log("stopping watcher");
  const cleanups = [];
  for (const p of pages.values()) {
    cleanups.push((async () => {
      try {
        await p.s.eval("window.__gwp && window.__gwp.dispose ? (window.__gwp.dispose(), 1) : 0", { timeoutMs: 1000 });
        if (p.scriptId) await p.s.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: p.scriptId }, { timeoutMs: 1000 });
      } catch {}
      try { p.s.close(); } catch {}
    })());
  }
  await Promise.allSettled(cleanups);
  process.exit(code);
}
process.on("SIGINT", () => void shutdown(0));
process.on("SIGTERM", () => void shutdown(0));

async function main() {
  console.log(`gwp-allow ${PKG.version}: auto-click Allow on Gemini Work pages (Ctrl-C to stop)`);
  let reachable = false;
  try {
    await listTargets(opts.port, { timeoutMs: 1000 });
    reachable = true;
  } catch {}
  if (!reachable) {
    if (!opts.launch) {
      die(`cannot reach Chrome DevTools on port ${opts.port}; start Chrome with --remote-debugging-port=${opts.port} or drop --no-launch`);
    }
    const chrome = findChrome();
    if (!chrome) die("Chrome/Chromium/Edge not found; install one or set CHROME_PATH");
    const { pid, mode } = launchBrowser({ chrome, port: opts.port, profile: opts.profile, headless: opts.headless, url: GEMINI_URL });
    launchedHeadless = /headless/i.test(mode);
    log(`launched browser (${mode}), pid ${pid}, CDP :${opts.port}, profile ${opts.profile}; sign in to Google in that window if asked`);
    const deadline = Date.now() + 20000;
    for (;;) {
      if (stopping) return;
      try { await listTargets(opts.port, { timeoutMs: 1000 }); break; } catch (e) {
        if (Date.now() > deadline) die(`Chrome did not open DevTools on port ${opts.port}: ${e.message}`);
        await sleep(300);
      }
    }
  }
  log(`watching tabs matching "${opts.urlMatch}" on CDP :${opts.port}`);
  while (!stopping) {
    await scan();
    for (const p of pages.values()) tick(p);
    await sleep(opts.pollMs);
  }
}

main().catch((e) => die(e.stack || String(e)));
