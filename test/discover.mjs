#!/usr/bin/env node
// Pure unit tests for discovery helpers (no browser needed).
import assert from 'node:assert/strict';
import { planDiscovery, shouldCloseAutoTab, planDiscoveryActions, normalizeDiscoveryState } from '../src/discover.mjs';
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { console.error('FAIL  ' + name + '  ' + e.message); process.exitCode = 1; } };

test('baseline records all seen and opens none', () => {
  const items = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }];
  const r = planDiscovery(new Set(['a', 'b']), items, new Set(), 15);
  assert.deepEqual(r.toOpen, []);
  assert.deepEqual([...r.nextSeen].sort(), ['a', 'b']);
});
test('new ID in top window is opened and marked seen', () => {
  const r = planDiscovery(new Set(['old1', 'old2']), [{ id: 'old1' }, { id: 'new1', title: 'New' }, { id: 'old2' }], new Set(['old2']), 15);
  assert.deepEqual(r.nextSeen.has('new1'), true);
  assert.deepEqual(r.toOpen.map((x) => x.id), ['new1']);
});
test('already-open new conversation is recorded but not opened twice', () => {
  const r = planDiscovery(new Set(['old']), [{ id: 'open1' }, { id: 'old' }], new Set(['open1']), 15);
  assert.deepEqual(r.toOpen, []);
  assert.equal(r.nextSeen.has('open1'), true);
});
test('unseen old item outside top window is ignored, not opened', () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ id: 'id' + i }));
  const r = planDiscovery(new Set(['id0']), items, new Set(), 3);
  assert.deepEqual(r.toOpen.map((x) => x.id), ['id1', 'id2']);
  assert.equal(r.nextSeen.has('id19'), true);
  assert.equal(r.ignored.some((x) => x.id === 'id19'), true);
});
test('closes only over-cap idle auto-opened tab', () => {
  const base = { totalConvTabs: 6, maxConvTabs: 5, openedAt: 0, now: 31 * 60000, idleMs: 30 * 60000, busy: false, allow: false };
  assert.equal(shouldCloseAutoTab(base), true);
  assert.equal(shouldCloseAutoTab({ ...base, totalConvTabs: 5 }), false);
  assert.equal(shouldCloseAutoTab({ ...base, busy: true }), false);
  assert.equal(shouldCloseAutoTab({ ...base, allow: true }), false);
  assert.equal(shouldCloseAutoTab({ ...base, totalConvTabs: 7, now: 1000 }), false);
  assert.equal(shouldCloseAutoTab({ ...base, totalConvTabs: 6, now: 1000 }), false);
  assert.equal(shouldCloseAutoTab({ ...base, loading: true }), false);
});
const NOW = 1_800_000_000_000;
const tab = (id, conv) => ({ id, url: 'https://gemini.google.com/app/' + conv });
const item = (id) => ({ id, title: 't-' + id });

test('planner never reopens a conversation that already has an open tab', () => {
  const st = normalizeDiscoveryState({ seen: [], opened: {}, autoClosed: {}, tabs: {} });
  const r = planDiscoveryActions({ items: [item('c1')], targets: [tab('t1', 'c1')], state: st, now: NOW });
  assert.deepEqual(r.planOpens, []);
  assert.deepEqual(r.closeTargetIds, []);
});
test('planner never multiplies tabs over repeated scans of the same conversation', () => {
  let st = normalizeDiscoveryState({ seen: ['old'] });
  let targets = [];
  for (let round = 0; round < 50; round++) {
    const r = planDiscoveryActions({ items: [item('new1')], targets, state: st, now: NOW + round * 1000 });
    st = r.state;
    if (r.planOpens.length) targets = [tab('live', 'new1')];
  }
  assert.equal(targets.length, 1);
  assert.deepEqual(planDiscoveryActions({ items: [item('new1')], targets, state: st, now: NOW + 60000 }).closeTargetIds, []);
});
test('planner closes duplicate tabs of the same conversation immediately', () => {
  const r = planDiscoveryActions({ items: [item('c1')], targets: [tab('a', 'c1'), tab('b', 'c1'), tab('c', 'c1')], state: {}, now: NOW });
  assert.deepEqual(r.closeTargetIds, ['b', 'c']);
});
test('planner keeps newest N distinct conversations active and spares busy/allow/manual tabs', () => {
  const convs = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'];
  const opened = {}, tabs = {};
  convs.forEach((c, i) => { opened[c] = { at: NOW - (7 - i) * 600000 }; tabs['t' + c] = { firstSeenAt: opened[c].at }; });
  const st = normalizeDiscoveryState({ seen: convs, opened, autoClosed: {}, tabs });
  const targets = convs.map((c) => tab('t' + c, c));
  const infoById = {
    tc4: { loading: false, busy: false, allow: false },
    tc5: { loading: false, busy: true, allow: false },
    tc6: { loading: false, busy: false, allow: true },
  };
  const r = planDiscoveryActions({ items: convs.map(item), targets, state: st, infoById, now: NOW, opts: { maxConvTabs: 3 } });
  assert.deepEqual(r.closeTargetIds, ['tc4']);
  assert.equal(r.state.autoClosed.c4, NOW);
});
test('closed-by-us tab does not bounce back open before cooldown and topK', () => {
  const st = normalizeDiscoveryState({ seen: ['c1'], autoClosed: { c1: NOW - 60000 } });
  const early = planDiscoveryActions({ items: [item('c1')], targets: [], state: st, now: NOW, opts: { reopenCooldownMs: 1200000 } });
  assert.deepEqual(early.planOpens, []);
  st.autoClosed.c1 = NOW - 1200001;
  const later = planDiscoveryActions({ items: [item('c1')], targets: [], state: st, now: NOW, opts: { reopenCooldownMs: 1200000, reopenTopK: 4 } });
  assert.equal(later.planOpens.length, 1);
  const outside = planDiscoveryActions({ items: [item('w'), item('x'), item('y'), item('z'), item('c1')], targets: [], state: st, now: NOW, opts: { reopenCooldownMs: 1200000, reopenTopK: 4 } });
  assert.ok(!outside.planOpens.some((o) => o.id === 'c1'));
});
test('missing state fields never crash cleanup and opens per cycle are capped', () => {
  assert.doesNotThrow(() => planDiscoveryActions({ items: [item('c1'), item('c2'), item('c3')], targets: [tab('t1', 'c1'), tab('t2', 'c2')], state: { opened: { c1: {} } }, now: NOW, opts: { maxConvTabs: 0, closeIdleMs: 0 } }));
  const r = planDiscoveryActions({ items: ['a', 'b', 'c', 'd'].map(item), targets: [], state: {}, now: NOW, opts: { maxOpensPerCycle: 2 } });
  assert.deepEqual(r.planOpens.map((x) => x.id), ['a', 'b']);
});

test('stuck blank skeleton older than loadingGraceMs is closed while fresh loading tab survives', () => {
  const st = normalizeDiscoveryState({ opened: { c1: { at: NOW - 600000 }, c2: { at: NOW - 590000 }, c3: { at: NOW - 580000 } }, tabs: { tc1: { firstSeenAt: NOW - 600000 }, tc2: { firstSeenAt: NOW - 590000 }, tc3: { firstSeenAt: NOW - 30000 } } });
  const r = planDiscoveryActions({ items: [item('c3'), item('c2'), item('c1')], targets: [tab('tc3', 'c3'), tab('tc2', 'c2'), tab('tc1', 'c1')], state: st, infoById: { tc1: { loading: true, busy: false, allow: false }, tc3: { loading: true, busy: false, allow: false } }, now: NOW, opts: { maxConvTabs: 1 } });
  assert.ok(r.closeTargetIds.includes('tc1'));
  assert.ok(!r.closeTargetIds.includes('tc3'));
});
test('closed task behind pinned items in sidebar is auto-reopened after cooldown', () => {
  const st = normalizeDiscoveryState({ seen: ['p0','p1','p2','p3','p4','p5','p6', 'taskC'], opened: { taskC: { at: NOW - 600000 } }, autoClosed: { taskC: NOW - 240000 } });
  const items = [item('p0'), item('p1'), item('p2'), item('p3'), item('p4'), item('p5'), item('p6'), item('taskC')];
  const r = planDiscoveryActions({ items, targets: [], state: st, now: NOW });
  assert.ok(r.planOpens.some((o) => o.id === 'taskC'));
});
console.log(`\n${passed} passed`);
