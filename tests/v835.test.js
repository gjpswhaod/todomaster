// v8.3.5：AI 週報存在 catalog.weekly.cur，跨裝置同步
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const plain = x => JSON.parse(JSON.stringify(x));
const report = (start, extra = {}) => ({ start, end: start, generatedAt: 1, ai: null, aiError: null, aiTriedAt: 0, stats: { count: 1, items: [{ title: 'x' }] }, ...extra });

test('週報存進 catalog（不含任務明細），合併時較晚者為準，另一台讀得到', () => {
    const A = makeApp(lib, []), B = makeApp(lib, []);
    A._wrSave(report('2026-12-06', { ai: 'A' }));
    assert.equal(A.catalog.weekly.cur.stats.items, undefined);
    assert.equal(B._wrLoad(), null);
    const merged = lib.mergeCatalog(B.catalog, A.catalog, Date.now());
    B._applyState({ tasks: [], tags: [], overdueLossLog: [], deletedTasks: {}, catalog: merged });
    assert.equal(B._wrLoad().ai, 'A');
    assert.equal(B._wrLoad().at, undefined);
    B._wrSave(report('2026-12-06', { ai: 'B' }));
    const m2 = lib.mergeCatalog(A.catalog, B.catalog, Date.now());
    assert.equal(plain(m2.weekly.cur).ai, 'B');
});

test('舊版存在本機 localStorage 的週報搬進 catalog', () => {
    lib.localStorage.setItem('todoWeeklyReport', JSON.stringify(report('2026-11-29', { generatedAt: 5 })));
    const app = makeApp(lib, []);
    assert.equal(app._wrLoad().start, '2026-11-29');
    app._wrMigrate();
    assert.equal(plain(app.catalog.weekly.cur).at, 5);
    assert.equal(lib.localStorage.getItem('todoWeeklyReport'), null);
});
