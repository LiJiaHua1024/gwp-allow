// 注入 Gemini 对话页的页内脚本：自动点击「允许 / Allow」、选择题卡、关掉休息提示。
// 由 bin/gwp-allow.mjs 通过 CDP 注入。/*MATCH*/null 会在注入前换成一个 URL 子串，
// 用来确认当前页仍是目标页面（避免标签页被导航去别的网站后还在乱点）。
(() => {
  const VERSION = 6;
  const MATCH = /*MATCH*/null;
  const prev = window.__gwpAllow;
  if (prev && prev.version === VERSION) return;
  if (prev && typeof prev.dispose === "function") { try { prev.dispose(); } catch {} }
  else if (prev && prev.observer) prev.observer.disconnect();

  const st = { version: VERSION, approved: 0, choices: 0, lastChoice: "", lastClickAt: 0, lastChoiceAt: 0,
    lastDomChange: Date.now(), observer: null, breaksDismissed: 0, lastBreakAt: 0, lastBreakText: "", sweepTimer: null, choiceTimer: null,
    disposed: false };
  window.__gwpAllow = st;
  const onTarget = () => !MATCH || location.href.includes(MATCH);

  // 后台标签页里 Gemini 会暂停渲染：批准卡不出现、DOM 不更新。这个浏览器只服务于本工具，
  // 页面永远当自己是前台，代价可忽略。退出时恢复原状。
  let visibilityPatched = false;
  const visibilityChange = (e) => e.stopImmediatePropagation();
  try {
    Object.defineProperty(document, "visibilityState", { get: () => "visible", configurable: true });
    Object.defineProperty(document, "hidden", { get: () => false, configurable: true });
    window.addEventListener("visibilitychange", visibilityChange, true);
    visibilityPatched = true;
  } catch {}

  st.dispose = () => {
    if (st.disposed) return;
    st.disposed = true;
    if (st.observer) { st.observer.disconnect(); st.observer = null; }
    if (st.sweepTimer) { clearTimeout(st.sweepTimer); st.sweepTimer = null; }
    if (st.choiceTimer) { clearTimeout(st.choiceTimer); st.choiceTimer = null; }
    if (visibilityPatched) {
      try {
        window.removeEventListener("visibilitychange", visibilityChange, true);
        delete document.visibilityState;
        delete document.hidden;
      } catch {}
    }
    if (window.__gwpAllow === st) delete window.__gwpAllow;
  };

  const label = (b) => (b.getAttribute("aria-label") || "").trim();
  const text = (b) => (b.textContent || "").trim();
  // 新版权限弹窗并排三个按钮：Don't allow / Allow once / Allow for this chat。
  // 永远优先点「Allow for this chat / 在此对话中允许」；旧版单按钮 Allow/允许 次之；Allow once 只作兜底。
  const allowRank = (t) => {
    const s = t.trim().toLowerCase();
    if (s === "allow for this chat" || s === "在此对话中允许" || s === "在此聊天中允许" || s === "允许此次对话") return 3;
    if (s === "allow" || s === "允许") return 2;
    if (s === "allow once" || s === "允许一次") return 1;
    return 0;
  };
  const allowRankOf = (b) => Math.max(allowRank(text(b)), allowRank(label(b)));
  // 历史批准卡的按钮是 disabled 的，只有当前待批的是 enabled；按钮可能没有 aria-label，两个通道都要看。
  // Don't allow / 不允许 与任何未知文案 rank 为 0，永不在候选里。
  const allowButtons = () => Array.from(document.querySelectorAll("button"))
    .filter((b) => !b.disabled && b.getAttribute("aria-disabled") !== "true" && allowRankOf(b) > 0)
    .filter((b) => b.getClientRects().length > 0 && getComputedStyle(b).visibility !== "hidden");

  st.clickAllow = () => {
    if (st.disposed || !onTarget()) return 0;
    const btns = allowButtons();
    if (!btns.length) return 0;
    const now = Date.now();
    if (now - st.lastClickAt < 800) return 0; // 一次 DOM 变化会触发多次回调，不防抖会连点
    let best = btns[0], bestRank = allowRankOf(best);
    for (const b of btns.slice(1)) {
      const r = allowRankOf(b);
      if (r >= bestRank) { best = b; bestRank = r; } // 同优先级取最下方（最新）的卡
    }
    st.lastClickAt = now;
    st.approved++;
    best.click();
    return 1;
  };

  const visible = (el) => {
    if (!el || !el.isConnected || !el.getClientRects().length) return false;
    for (let p = el; p; p = p.parentElement) {
      const css = getComputedStyle(p);
      if (p.hidden || p.getAttribute("aria-hidden") === "true" || css.display === "none" ||
          css.visibility === "hidden" || css.visibility === "collapse" || css.opacity === "0") return false;
    }
    return true;
  };

  // Gemini 偶尔弹「休息一下」提示：纯告知，只有一个"知道了"按钮。它是模态框，背景会被标成
  // aria-hidden。只认这一种提示；需要人做决定的弹窗（删除确认、方案选择、报错）按钮不止一个或
  // 文本不符，一律不碰。
  const BREAK_MARKERS = ["休息一下", "你已经与 Gemini 聊了好一会儿", "take a break"];
  const BREAK_ACK = ["知道了", "Got it"];
  st.dismissBreakReminder = () => {
    if (st.disposed || !onTarget()) return { dismissed: false, reason: "off-target" };
    const all = Array.from(document.querySelectorAll('mat-dialog-container[role="dialog"],[role="dialog"]')).filter(visible);
    // 嵌套的 role=dialog 只算最外层一个，避免同一弹窗被数成"多个"而拒绝处理。
    const outer = all.filter((d) => { for (let p = d.parentElement; p; p = p.parentElement) if (all.includes(p)) return false; return true; });
    const hits = outer.filter((d) => BREAK_MARKERS.some((m) => (d.innerText || d.textContent || "").toLowerCase().includes(m)));
    if (hits.length !== 1) return { dismissed: false, reason: hits.length ? "ambiguous" : "none" };
    const buttons = Array.from(hits[0].querySelectorAll("button"))
      .filter((b) => visible(b) && !b.disabled && b.getAttribute("aria-disabled") !== "true");
    if (buttons.length !== 1) return { dismissed: false, reason: "not-acknowledgement-only" };
    if (!BREAK_ACK.includes(text(buttons[0]))) return { dismissed: false, reason: "unexpected-button" };
    st.lastBreakText = (hits[0].innerText || hits[0].textContent || "").replace(/\s+/g, " ").slice(0, 200);
    st.lastBreakAt = Date.now();
    st.breaksDismissed++;
    buttons[0].click();
    return { dismissed: true, reason: "dismissed", text: st.lastBreakText };
  };

  // 选择题卡：Gemini 偶尔会弹「请选择推进方案 1/2/3 + 提交」，不点就整轮卡住。
  // 规则：有「推荐/Recommended/默认」标记就选它；没有就选第一项。
  const isSubmitBtn = (b) => /^(提交|Submit)$/.test(text(b)) && !b.disabled;
  const choiceCard = () => {
    const sub = Array.from(document.querySelectorAll("button")).find(isSubmitBtn);
    if (!sub) return null;
    let p = sub.parentElement;
    for (let k = 0; k < 8 && p; k++, p = p.parentElement) {
      const txt = p.innerText || "";
      if (txt.length > 1500) break;
      if (!/选择|方案|选项|choose|option/i.test(txt)) continue;
      const radios = Array.from(p.querySelectorAll("[role=radio],[role=option],mat-radio-button"));
      if (radios.length >= 2) return { root: p, sub, radios };
    }
    return null;
  };
  st.clickChoice = () => {
    if (st.disposed || !onTarget()) return 0;
    const c = choiceCard();
    if (!c) return 0;
    const now = Date.now();
    if (now - st.lastChoiceAt < 2000) return 0;
    st.lastChoiceAt = now;
    let pick = c.radios.find((r) => /推荐|Recommended|默认/i.test(r.innerText || ""));
    if (!pick) pick = c.radios[0];
    pick.click();
    st.choices++;
    st.lastChoice = (pick.innerText || "").replace(/\s+/g, " ").slice(0, 240);
    st.choiceTimer = setTimeout(() => { st.choiceTimer = null; if (st.disposed) return; try { c.sub.click(); } catch (e) {} }, 300);
    return 1;
  };

  const hasComposer = () => !!document.querySelector('rich-textarea div[contenteditable="true"], div[contenteditable="true"][role="textbox"]');
  const hasSignIn = () => Array.from(document.querySelectorAll("a,button"))
    .some((e) => ["登录", "Sign in"].includes(text(e)));

  st.snapshot = () => {
    const btns = Array.from(document.querySelectorAll("button"));
    return {
      version: VERSION,
      url: location.href,
      approved: st.approved,
      pending: allowButtons().length,
      choicePending: !!choiceCard(),
      choices: st.choices,
      lastChoice: st.lastChoice,
      breaksDismissed: st.breaksDismissed,
      busy: btns.some((b) => /停止|Stop/.test(label(b))),
      // 计算机使用任务（<crust-task>）忙时会在云端跑长步骤，没有流请求不等于死流，不能刷新。
      taskMode: !!document.querySelector("crust-task"),
      hasBox: hasComposer(),
      loginLost: !hasComposer() && hasSignIn(),
      domSilentMs: Date.now() - st.lastDomChange,
    };
  };

  const sweep = () => {
    if (st.disposed || !onTarget()) return;
    st.clickAllow();
    st.clickChoice();
    st.dismissBreakReminder();
  };
  st.poll = () => {
    sweep();
    return st.snapshot();
  };

  // DOM 变化只安排一次延迟检查（最多 100ms 一次），流式输出时不会每个文本变化都全页扫描。
  const scheduleSweep = () => {
    if (st.disposed || st.sweepTimer) return;
    st.sweepTimer = setTimeout(() => { st.sweepTimer = null; sweep(); }, 100);
  };
  const start = () => {
    if (st.disposed) return;
    st.observer = new MutationObserver((records) => {
      // Attribute-only changes (disabled/aria-disabled removed) must trigger Allow checks
      // without falsely resetting lastDomChange.
      if (records && records.length && records.every((r) => r.type === "attributes")) { scheduleSweep(); return; }
      st.lastDomChange = Date.now();
      scheduleSweep();
    });
    st.observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["disabled", "aria-disabled", "hidden"] });
    sweep();
  };
  if (document.body) start(); else document.addEventListener("DOMContentLoaded", start, { once: true });
})();
