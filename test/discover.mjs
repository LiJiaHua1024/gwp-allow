#!/usr/bin/env node
// Pure unit tests for discovery helpers (no browser needed).
import assert from 'node:assert/strict';
import { planDiscovery, shouldCloseAutoTab } from '../src/discover.mjs';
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
console.log(`\n${passed} passed`);
