#!/usr/bin/env node
// gwp-allow：自动点击 Gemini Work 页面（gemini.google.com/app）上的「允许 / Allow」。
// 依赖 Node >= 22（自带 fetch 与 WebSocket）和本机 Chrome / Chromium / Edge。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listTargets, connect, sleep } from "../src/cdp.mjs";
import { findChrome, launchBrowser } from "../src/chrome.mjs";
import { SIDEBAR_EXPR, TAB_INFO_EXPR, normalizeDiscoveryState, planDiscoveryActions } from "../src/discover.mjs";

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
  --url-match <text>   URL substring of tabs to watch (default: gemini.google.com/app/).
                       One conversation only: --url-match "gemini.google.com/app/<id>"
  --discover           Watch the Gemini sidebar for newly opened conversations and open
                       them in this browser so they are auto-approved too. Old unseen
                       conversations are not opened and already-open conversations are
                       never opened twice; extra duplicate tabs are closed immediately.
                       The newest 5 conversations stay active and older idle auto-opened
                       tabs are closed (idle 30 min).
  --net-stall-ms <ms>      Busy tab with no open stream request and no DOM change for this
                       long: reload the same tab so Allow buttons render again (default
                       180000, 0 disables). Never sends any message.
  --silent-reload-ms <ms>  Busy tab with no activity at all for this long: reload the same
                       tab (default 900000, 0 disables). Never sends any message.
  --skeleton-reload-ms <ms> Tab without a composer (failed load / network blip) for this
                       long: reload the same tab, at most 3 times per hour (default 90000,
                       0 disables).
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
    urlMatch: "gemini.google.com/app/",
    discover: false,
    netStallMs: 180000,
    silentReloadMs: 900000,
    skeletonReloadMs: 90000,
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
      case "--discover": opts.discover = true; break;
      case "--net-stall-ms": case "--silent-reload-ms": case "--skeleton-reload-ms": {
        const n = Number(val());
        if (!Number.isFinite(n) || n < 0) die(`${a} must be a non-negative number`);
        if (a === "--net-stall-ms") opts.netStallMs = n;
        else if (a === "--silent-reload-ms") opts.silentReloadMs = n;
        else opts.skeletonReloadMs = n;
        break;
      }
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
const DISCOVER_POLL_MS = 20000;
const DISCOVER_TOP_WINDOW = 15;
const DISCOVER_MAX_CONV_TABS = 5;
const DISCOVER_CLOSE_IDLE_MS = 30 * 60 * 1000;
const DISCOVERY_STATE_FILE = path.join(os.homedir(), ".gwp-allow", "discovery-state.json");
function loadDiscoveryState() {
  try { return normalizeDiscoveryState(JSON.parse(fs.readFileSync(DISCOVERY_STATE_FILE, "utf8"))); }
  catch { return null; }
}
function saveDiscoveryState(st) {
  const tmp = DISCOVERY_STATE_FILE + "." + process.pid + ".tmp";
  try {
    fs.mkdirSync(path.dirname(DISCOVERY_STATE_FILE), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(st));
    fs.renameSync(tmp, DISCOVERY_STATE_FILE);
  } catch (e) {
    log("failed to persist discovery state (kept in memory):", e.message);
    try { fs.unlinkSync(tmp); } catch {}
  }
}
let discoveryState = loadDiscoveryState();
async function closeTabTarget(targetId) {
  const url = tabsUrl("/json/close/" + encodeURIComponent(targetId));
  const req = (async () => {
    let r = await fetch(url, { method: "GET" });
    if (r.status === 405) r = await fetch(url, { method: "PUT" });
    return r.ok;
  })();
  return Promise.race([req, sleep(8000).then(() => false)]).catch(() => false);
}
async function openTabUrl(url) {
  return Promise.race([
    fetch(tabsUrl("/json/new?" + encodeURIComponent(url)), { method: "PUT", signal: AbortSignal.timeout(10000) }).then((r) => r.ok),
    sleep(12000).then(() => false),
  ]).catch(() => false);
}
const convIdOf = (url) => { const m = typeof url === "string" && url.match(/\/app\/([\w-]+)/); return m ? m[1] : null; };
const tabsUrl = (p) => `http://127.0.0.1:${opts.port}${p}`;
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
  const page = { id: target.id, s, scriptId, url: target.url, approved: 0, choices: 0, breaks: 0, loginWarned: false, ticking: false, lastError: null,
    lastActivity: Date.now(), skeletonSince: 0, skelReload: { attempts: [], lastAt: 0 },
    net: { open: new Set(), lastAt: Date.now(), armed: false } };
  // 网络层死流检测：Gemini 每轮都有打开的流请求（processSession / batchexecute）。
  // 页面显示忙、但这类请求一个都没打开，且 DOM 也不动，就是流断了（批准卡不渲染这种）。
  const STREAM = /processSession|batchexecute/;
  s.on("Network.requestWillBeSent", (e) => {
    const u = e.request && e.request.url ? e.request.url : "";
    if (!STREAM.test(u)) return;
    page.net.open.add(e.requestId);
    page.net.armed = true; // 见过至少一条流请求后，才敢用"没有打开的流"判断死流
    page.net.lastAt = Date.now();
  });
  s.on("Network.dataReceived", (e) => { if (page.net.open.has(e.requestId)) page.net.lastAt = Date.now(); });
  const streamDone = (e) => { if (page.net.open.delete(e.requestId)) page.net.lastAt = Date.now(); };
  s.on("Network.loadingFinished", streamDone);
  s.on("Network.loadingFailed", streamDone);
  await s.send("Network.enable").catch(() => {});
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
    // Never attach/poll multiple tabs of the same conversation: keep the already-attached one.
    const byConv = new Map();
    for (const t of targets) {
      if (!matches(t.url)) continue;
      const c = convIdOf(t.url);
      if (!c) continue;
      if (!byConv.has(c)) byConv.set(c, []);
      byConv.get(c).push(t);
    }
    for (const [conv, group] of byConv) {
      if (group.length < 2) continue;
      const keeper = group.find((t) => pages.has(t.id)) || group[0];
      for (const t of group) {
        if (t.id === keeper.id) continue;
        if (await closeTabTarget(t.id)) {
          const p = pages.get(t.id);
          if (p) { p.s.close(); pages.delete(t.id); }
          log(`closed duplicate conversation tab ${t.id} (${conv})`);
        }
      }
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
    const raw = await page.s.eval("window.__gwpAllow && window.__gwpAllow.poll ? JSON.stringify(window.__gwpAllow.poll()) : null");
    if (!raw) {
      await page.s.eval(pageAgent + ";1");
      page.lastError = null;
      return;
    }
    const snap = JSON.parse(raw);
    page.lastError = null;
    const now = Date.now();
    const prevApproved = page.approved;
    if (snap.approved > page.approved) {
      log(`approved ${snap.approved - page.approved} (total ${snap.approved}) on ${page.id}`);
      page.approved = snap.approved;
    }
    if (snap.approved !== prevApproved || Number(snap.domSilentMs || 0) < 8000) page.lastActivity = now;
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
    // 死流检测：只刷新同一标签页，不发送任何消息，避免网络断流后点不到 Allow。
    const netDead = !snap.taskMode && snap.busy && opts.netStallMs > 0 && page.net.armed && page.net.open.size === 0 &&
      now - page.net.lastAt > opts.netStallMs && Number(snap.domSilentMs || 0) > opts.netStallMs;
    const silentTooLong = !snap.taskMode && snap.busy && opts.silentReloadMs > 0 && now - page.lastActivity > opts.silentReloadMs;
    if (netDead || silentTooLong) {
      log(`stall reload ${page.id}: ${netDead ? "network stream dead" : "busy with no change"} (no message sent)`);
      page.lastActivity = now;
      page.net.lastAt = now;
      page.net.open.clear();
      page.net.armed = false;
      await page.s.send("Page.reload").catch((e) => log(`reload ${page.id} failed: ${e.message}`));
      return;
    }
    if (!snap.taskMode && !snap.loginLost && !snap.hasBox && !snap.busy && opts.skeletonReloadMs > 0) {
      page.skeletonSince ||= now;
      if (now - page.skeletonSince > opts.skeletonReloadMs) {
        const recent = page.skelReload.attempts.filter((t) => now - t < 3600000);
        if (recent.length < 3 && now - page.skelReload.lastAt > 300000) {
          page.skelReload.attempts = [...recent, now];
          page.skelReload.lastAt = now;
          page.skeletonSince = now;
          log(`stall reload ${page.id}: no composer for ${opts.skeletonReloadMs}ms (skeleton)`);
          page.net.lastAt = now;
          page.net.open.clear();
          page.net.armed = false;
          await page.s.send("Page.reload").catch((e) => log(`reload ${page.id} failed: ${e.message}`));
          return;
        }
      }
    } else {
      page.skeletonSince = 0;
    }
  } catch (e) {
    if (page.lastError !== e.message) { page.lastError = e.message; log(`tick ${page.id}: ${e.message}`); }
  } finally {
    page.ticking = false;
  }
}

async function readSidebar() {
  let best = [];
  for (const p of pages.values()) {
    if (stopping) break;
    try {
      const items = JSON.parse((await p.s.eval(SIDEBAR_EXPR)) || "[]");
      if (Array.isArray(items) && items.length > best.length) best = items;
    } catch {}
  }
  return best;
}

async function tabIdleInfo(t, attached) {
  if (attached) {
    try { return JSON.parse((await attached.s.eval(TAB_INFO_EXPR)) || "{}"); } catch { return { busy: true, allow: true }; }
  }
  let s;
  try {
    s = await connect(t.webSocketDebuggerUrl);
    return JSON.parse((await s.eval(TAB_INFO_EXPR)) || "{}");
  } catch { return { busy: true, allow: true }; }
  finally { try { s && s.close(); } catch {} }
}

async function discoverStep() {
  if (!pages.size && !discoveryState) return;
  const items = await readSidebar();
  if (!items.length) return;
  const targets = await listTargets(opts.port);
  if (!discoveryState) {
    discoveryState = normalizeDiscoveryState({ seen: items.map((x) => x.id) });
    saveDiscoveryState(discoveryState);
    log(`discover baseline ${discoveryState.seen.length} conversations`);
    return;
  }
  const convTabs = targets.filter((t) => convIdOf(t.url));
  const countByConv = new Map();
  for (const t of convTabs) {
    const c = convIdOf(t.url);
    countByConv.set(c, (countByConv.get(c) || 0) + 1);
  }
  const ordered = [];
  const seenC = new Set();
  for (const it of items) if (countByConv.has(it.id) && !seenC.has(it.id)) { seenC.add(it.id); ordered.push(it.id); }
  for (const c of countByConv.keys()) if (!seenC.has(c)) { seenC.add(c); ordered.push(c); }
  const protectedSet = new Set(ordered.slice(0, DISCOVER_MAX_CONV_TABS));
  const infoById = {};
  for (const t of convTabs) {
    const c = convIdOf(t.url);
    if (!protectedSet.has(c) || countByConv.get(c) > 1) {
      if ((discoveryState.opened && c in discoveryState.opened) || countByConv.get(c) > 1) {
        infoById[t.id] = await tabIdleInfo(t, pages.get(t.id));
      }
    }
  }
  const plan = planDiscoveryActions({
    items, targets, state: discoveryState, infoById, now: Date.now(),
    opts: { topWindow: DISCOVER_TOP_WINDOW, maxConvTabs: DISCOVER_MAX_CONV_TABS, closeIdleMs: DISCOVER_CLOSE_IDLE_MS },
  });
  for (const p of plan.planOpens) {
    // Re-check live tabs immediately before opening so concurrent runs cannot duplicate.
    const live = await listTargets(opts.port).catch(() => []);
    if (live.some((t) => convIdOf(t.url) === p.id)) { log(`skip open (tab already open): ${p.id}`); continue; }
    let openedOk = false;
    if (await openTabUrl(GEMINI_URL + "/" + p.id)) {
      openedOk = true;
      log(p.isNew ? `discovered new conversation ${p.id} "${p.title}" -> opened` : `reopened active conversation ${p.id} -> opened`);
    } else {
      log(`open discovered ${p.id} failed`);
    }
    if (!openedOk) { plan.state.seen = plan.state.seen.filter((x) => x !== p.id); delete plan.state.opened[p.id]; log("will retry open next cycle:", p.id); }
    await sleep(1500);
  }
  discoveryState = plan.state;
  saveDiscoveryState(discoveryState);
  for (const tid of plan.closeTargetIds) {
    if (await closeTabTarget(tid)) log(`closed idle/duplicate auto-opened tab ${tid}`);
    await sleep(300);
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
        await p.s.eval("window.__gwpAllow && window.__gwpAllow.dispose ? (window.__gwpAllow.dispose(), 1) : 0", { timeoutMs: 1000 });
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
  let lastDiscoverAt = 0;
  while (!stopping) {
    await scan();
    for (const p of pages.values()) tick(p);
    if (opts.discover && Date.now() - lastDiscoverAt >= DISCOVER_POLL_MS) {
      lastDiscoverAt = Date.now();
      try { await discoverStep(); } catch (e) { log(`discover error: ${e.message}`); }
    }
    await sleep(opts.pollMs);
  }
}

main().catch((e) => die(e.stack || String(e)));
