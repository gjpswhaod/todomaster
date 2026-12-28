// v8.6.0：「今日產出」併入統計（今天＝本日產出，可事後編輯；上週＝上週統計＋AI 週報）
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const plain = x => JSON.parse(JSON.stringify(x));
function sleepApp(deviceId) {
    const app = makeApp(lib, []);
    app.deviceId = deviceId;
    app.checkSleepLock = () => {};
    return app;
}

test('事後編輯產出：改文字、標成已編輯；清空＝刪除', () => {
    const app = sleepApp('A');
    app.logSleepOutput('讀病理', '讀完 1–20 頁');
    app.logSleepOutput('寫報告', '寫完前言');
    const day = lib.sleepDayOf(Date.now());
    const rows = () => plain(lib.buildSleepSummary(app.catalog.sleep, day).rows);
    const [r1, r2] = rows();
    assert.ok(app.editSleepOutput(r1.ref, '讀完 1–30 頁\n下一步：畫圖'));
    assert.deepEqual(rows().map(r => [r.task, r.text, !!r.edited]), [['讀病理', '讀完 1–30 頁\n下一步：畫圖', true], ['寫報告', '寫完前言', false]]);
    assert.ok(app.editSleepOutput(r2.ref, '  '));
    assert.deepEqual(rows().map(r => r.task), ['讀病理']);
    assert.match(lib.sleepSummaryMarkdown(lib.buildSleepSummary(app.catalog.sleep, day)), /• 讀完 1–30 頁<br>• 下一步：畫圖/);
    assert.equal(app.editSleepOutput('d_A:123', 'x'), false);   // 找不到的產出不寫
});

test('別台裝置的產出也能編輯：編輯記在自己這台，同步合併後以最新的為準', () => {
    const a = sleepApp('A'), b = sleepApp('B');
    a.logSleepOutput('x', 'A 寫的');
    b.catalog = lib.mergeCatalog(b.catalog, a.catalog, Date.now());
    const day = lib.sleepDayOf(Date.now());
    const ref = lib.buildSleepSummary(b.catalog.sleep, day).rows[0].ref;
    assert.ok(b.editSleepOutput(ref, 'B 改過'));
    assert.equal(b.catalog.sleep.d_A.outputs[0].text, 'A 寫的');   // 不動 A 的紀錄
    const merged = lib.mergeCatalog(a.catalog, b.catalog, Date.now());
    assert.deepEqual(plain(lib.buildSleepSummary(merged.sleep, day).rows.map(r => r.text)), ['B 改過']);
    a.catalog = merged;
    assert.ok(a.editSleepOutput(ref, 'A 再改'));
    const merged2 = lib.mergeCatalog(b.catalog, a.catalog, Date.now());
    assert.deepEqual(plain(lib.buildSleepSummary(merged2.sleep, day).rows.map(r => r.text)), ['A 再改']);
});

test('編輯紀錄跟著產出一起只留最近幾天', () => {
    const dev = lib.normalizeSleepDev({ outputs: [], edits: [{ ref: 'd_A:1', day: '2026-11-01', text: 'old', at: 5 }, { ref: 'd_A:2', day: '2026-12-10', text: 'new', at: 6 }] });
    assert.deepEqual(plain(lib.pruneSleepDev(dev, '2026-12-14').edits.map(e => e.text)), ['new']);
});

test('統計「上週」＝上週日～週六，不含這週完成的任務', () => {
    const today = lib.localDateStr();
    const { start, end } = lib.weekRangeFor(today);
    const mk = (id, d) => ({ id, title: id, date: d, time: null, estimatedTime: '30min', blocks: 1, completedBlocks: 1, category: 'career', tags: [],
        completed: true, completedDate: d, completedAt: d + 'T10:00:00', plannedTime: 30, actualTime: 30 });
    const app = makeApp(lib, [mk('in1', start), mk('in2', end), mk('before', lib.addDaysToDate(start, -1)), mk('now', today)]);
    assert.deepEqual(plain(app._statsRange('lastweek')), { startDateStr: start, endDateStr: end });
    assert.deepEqual(plain(app._collectStatsData('lastweek').stats.tasks.map(t => t.id).sort()), ['in1', 'in2']);
    assert.ok(app._collectStatsData('week').stats.tasks.some(t => t.id === 'now'));
});
