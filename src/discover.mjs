// Helpers for optional new-conversation discovery from the Gemini sidebar.
// Discovery only opens tabs for new conversation IDs; page-agent handles Allow clicks.
export const SIDEBAR_EXPR = `JSON.stringify([...document.querySelectorAll('gem-nav-list-item[data-conversation-id]')].map(e => { const id = (e.getAttribute('data-conversation-id') || '').replace(/^c_/, ''); return { id, title: ((e.innerText || '').trim().split('\\n')[0] || '').slice(0, 60) }; }).filter(x => /^[\\w-]{1,80}$/.test(x.id)))`;
export const TAB_INFO_EXPR = `JSON.stringify({ ready: document.readyState, bodyLen: (document.body && document.body.innerText || '').length, hasComposer: !!document.querySelector('rich-textarea div[contenteditable="true"], div[contenteditable="true"][role="textbox"]'), responses: document.querySelectorAll('model-response').length, loading: document.readyState !== 'complete' || !document.body || (document.body.innerText || '').length < 200 || !document.querySelector('rich-textarea div[contenteditable="true"], div[contenteditable="true"][role="textbox"]'), busy: [...document.querySelectorAll('button')].some(b => /停止|Stop/.test((b.getAttribute('aria-label') || '') + (b.innerText || ''))), allow: [...document.querySelectorAll('button')].some(b => !b.disabled && /^(允许|Allow|允许一次|Allow once|允许此次对话|在此对话中允许|在此聊天中允许|Allow for this chat)$/i.test((b.innerText || b.getAttribute('aria-label') || '').trim())) })`;

// Decide which sidebar items are newly seen. New conversations appear near the top
// (after pinned items); unseen old items below topWindow are recorded but not opened.
export function planDiscovery(seen, items, openIds = new Set(), topWindow = 15) {
  const nextSeen = new Set(seen || []);
  const toOpen = [], ignored = [];
  if (!Array.isArray(items)) return { nextSeen, toOpen, ignored };
  items.forEach((item, idx) => {
    if (!item || typeof item.id !== 'string' || !/^[\w-]{1,80}$/.test(item.id) || nextSeen.has(item.id)) return;
    nextSeen.add(item.id);
    if (idx >= topWindow) { ignored.push(item); return; }
    if (openIds.has(item.id)) return;
    toOpen.push(item);
  });
  return { nextSeen, toOpen, ignored };
}

export function shouldCloseAutoTab({ totalConvTabs, maxConvTabs, openedAt, now, idleMs, busy, allow, loading }) {
  if (totalConvTabs <= maxConvTabs) return false;
  if (loading || busy || allow) return false;
  if (now - openedAt < idleMs) return false;
  return true;
}

export const DEFAULT_DISCOVER_OPTS = {
  topWindow: 15,
  maxConvTabs: 5,
  closeIdleMs: 30 * 60000,
  loadingGraceMs: 3 * 60000,
  reopenCooldownMs: 3 * 60000,
  reopenTopK: 15,
  maxOpensPerCycle: 3,
};

export function normalizeDiscoveryState(raw) {
  const st = raw && typeof raw === 'object' ? raw : {};
  return {
    seen: Array.isArray(st.seen) ? st.seen.filter((x) => typeof x === 'string') : [],
    opened: st.opened && typeof st.opened === 'object' ? { ...st.opened } : {},
    autoClosed: st.autoClosed && typeof st.autoClosed === 'object' ? { ...st.autoClosed } : {},
    tabs: st.tabs && typeof st.tabs === 'object' ? { ...st.tabs } : {},
  };
}

// Pure planner for discovery + cleanup. Never mutates inputs.
// Invariants:
//  - a conversation that already has an open tab (or is scheduled this round) is never opened again
//  - extra duplicate tabs of the same conversation are scheduled to close immediately
//  - the newest maxConvTabs distinct conversations stay active; older auto-opened tabs close only when idle
//  - a conversation closed by us is only auto-reopened after cooldown and back in top reopenTopK
export function planDiscoveryActions({ items = [], targets = [], state: rawState, infoById = {}, now = Date.now(), opts = {} }) {
  const o = { ...DEFAULT_DISCOVER_OPTS, ...opts };
  const state = normalizeDiscoveryState(rawState);
  const seenSet = new Set(state.seen);
  const convIdOf = (url) => { const m = typeof url === 'string' && url.match(/\/app\/([\w-]+)/); return m ? m[1] : null; };

  const byConv = new Map();
  for (const t of targets || []) {
    if (!t || typeof t.id !== 'string') continue;
    const conv = convIdOf(t.url);
    if (!conv) continue;
    if (!byConv.has(conv)) byConv.set(conv, []);
    byConv.get(conv).push(t);
  }

  const nextTabs = {};
  for (const group of byConv.values()) {
    for (const t of group) nextTabs[t.id] = state.tabs[t.id] || { firstSeenAt: now };
  }
  state.tabs = nextTabs;

  const planOpens = [];
  const scheduled = new Set();
  const limit = Math.min(items.length, o.topWindow);
  // Reopen previously active closed tasks FIRST, then open brand-new sidebar conversations.
  for (const phase of ['reopen', 'new']) {
    for (let idx = 0; idx < limit; idx++) {
      if (planOpens.length >= o.maxOpensPerCycle) break;
      const item = items[idx];
      if (!item || typeof item.id !== 'string' || !/^[\w-]{1,80}$/.test(item.id)) continue;
      if (byConv.has(item.id) || scheduled.has(item.id)) continue;
      if (phase === 'reopen') {
        if (!seenSet.has(item.id)) continue;
        const lastClosed = Number(state.autoClosed[item.id] || 0);
        if (lastClosed > 0 && idx < o.reopenTopK && now - lastClosed >= o.reopenCooldownMs) {
          scheduled.add(item.id);
          state.opened[item.id] = { at: now, title: item.title || '' };
          planOpens.push({ id: item.id, title: item.title || '', isNew: false });
        }
      } else if (!seenSet.has(item.id)) {
        seenSet.add(item.id);
        state.seen.push(item.id);
        scheduled.add(item.id);
        state.opened[item.id] = { at: now, title: item.title || '' };
        planOpens.push({ id: item.id, title: item.title || '', isNew: true });
      }
    }
  }

  const closeSet = new Set();
  const closeAllOfConv = new Set();
  for (const group of byConv.values()) {
    if (group.length < 2) continue;
    for (const t of group.slice(1)) closeSet.add(t.id);
  }

  const recency = [];
  const recSeen = new Set();
  for (const item of items) {
    if (byConv.has(item.id) && !recSeen.has(item.id)) { recSeen.add(item.id); recency.push(item.id); }
  }
  const restConvs = [...byConv.keys()].filter((c) => !recSeen.has(c)).sort((a, b) => {
    const ta = Number(state.opened[a]?.at || state.tabs[byConv.get(a)[0].id]?.firstSeenAt || 0);
    const tb = Number(state.opened[b]?.at || state.tabs[byConv.get(b)[0].id]?.firstSeenAt || 0);
    return tb - ta;
  });
  for (const c of restConvs) { recSeen.add(c); recency.push(c); }
  const protectedNewest = new Set(recency.slice(0, o.maxConvTabs));

  for (const conv of recency) {
    if (protectedNewest.has(conv) || !(conv in state.opened)) continue;
    const group = byConv.get(conv) || [];
    for (const t of group) {
      if (closeSet.has(t.id)) continue;
      const info = infoById[t.id];
      if (!info || info.busy || info.allow) continue;
      const firstSeen = Number(state.tabs[t.id]?.firstSeenAt || 0);
      const isLoading = info.loading && (now - firstSeen < o.loadingGraceMs);
      if (isLoading) continue;
      const effectiveAt = Math.max(Number(state.opened[conv]?.at || 0), firstSeen);
      const idleRequired = info.loading ? 0 : o.closeIdleMs;
      if (now - effectiveAt < idleRequired) continue;
      closeSet.add(t.id);
    }
    if (group.length && group.every((t) => closeSet.has(t.id))) closeAllOfConv.add(conv);
  }

  for (const conv of closeAllOfConv) state.autoClosed[conv] = now;
  for (const [c, ts] of Object.entries(state.autoClosed)) {
    if (now - Number(ts || 0) > 24 * 3600 * 1000) delete state.autoClosed[c];
  }

  return { planOpens, closeTargetIds: [...closeSet], state };
}
