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
