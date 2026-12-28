// v8.12.0 過程思考、過程與產出的歷史、週檢討保留幾份
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const plain = x => JSON.parse(JSON.stringify(x));
const today = () => lib.sleepDayOf(Date.now());
const T = (id, extra = {}) => ({ id, title: id, date: '2099-01-05', estimatedTime: '30min', category: 'career', tags: [], completed: false, ...extra });
function mk(deviceId, tasks = []) {
    const app = makeApp(lib, tasks);
    app.deviceId = deviceId;
    app.checkSleepLock = () => {};
    app.runningTaskId = null;
    return app;
}
const type = (app, task, text) => { const el = {}; app._bindProcess(el, task); el.value = text; el.oninput(); el.onblur(); return el; };
const summary = app => lib.buildSleepSummary(app.catalog.sleep, today(), app.catalog.process);
const keep = (catalog, v) => { catalog.prefs = { cur: { ...lib.THRESHOLD_DEFAULTS, ...v, at: 1 } }; return catalog; };

test('過程一個任務一段；和產出合併，同任務第二個 block 標同上；沒產出的也列出', () => {
    const app = mk('A', [T('讀病理', { blocks: 2 }), T('寫報告')]);
    type(app, app.tasks[0], '卡在分類|表\n換個角度');
    type(app, app.tasks[1], '先列大綱');
    app._saveOutputToTask(app.tasks[0], '第一段', '【Block 1/2】', '讀病理（Block 1/2）');
    app._saveOutputToTask(app.tasks[0], '第二段', '【Block 2/2】', '讀病理（Block 2/2）');
    const md = mode => lib.sleepSummaryMarkdown(summary(app), mode);
    assert.match(md(), /\| 讀病理（Block 1\/2） \| • 卡在分類\\\|表<br>• 換個角度 \| 第一段 \|/);
    assert.match(md(), /\| 讀病理（Block 2\/2） \| （同上） \| 第二段 \|/);
    assert.match(md(), /\| 寫報告 \| 先列大綱 \|  \|/);
    assert.equal(md('process').split('\n').length, 4);   // 表頭 2 行＋兩個任務
    assert.doesNotMatch(md('process'), /第一段/);
    assert.doesNotMatch(md('output'), /大綱|角度/);
    assert.equal(type(app, app.tasks[1], '改寫').value, '改寫');
    assert.match(md('process'), /改寫/);
});

test('子任務完成時沿用主任務寫的過程；子任務自己寫過就用自己的', () => {
    const app = mk('A', [T('p'), T('s1', { parentId: 'p' }), T('s2', { parentId: 'p' })]);
    type(app, app.tasks[0], '主任務的想法');
    assert.equal(app._procTask(app.tasks[1]).id, 'p');
    app._saveOutputToTask(app.tasks[1], '產出一');
    assert.equal(summary(app).rows[0].proc, '主任務的想法');
    app.runningTaskId = 's2';
    type(app, app.tasks[2], '子任務的想法');
    app.runningTaskId = null;
    assert.equal(app._procTask(app.tasks[2]).id, 's2');
});

test('兩台裝置：不同任務都留著，同一段以較晚的為準，清空也會同步', () => {
    const a = mk('A', [T('x'), T('y')]), b = mk('B', [T('x'), T('y')]);
    type(a, a.tasks[0], 'A 寫 x');
    b.catalog = lib.mergeCatalog(b.catalog, a.catalog, Date.now());
    type(b, b.tasks[0], 'B 改 x');
    type(b, b.tasks[1], 'B 寫 y');
    a.catalog = lib.mergeCatalog(a.catalog, b.catalog, Date.now());
    assert.deepEqual(plain(summary(a).rows.map(r => r.proc).sort()), ['B 寫 y', 'B 改 x'].sort());
    type(a, a.tasks[0], '');
    b.catalog = lib.mergeCatalog(b.catalog, a.catalog, Date.now());
    assert.deepEqual(plain(summary(b).rows.map(r => r.proc)), ['B 寫 y']);
});

test('保留天數與週數：過期的清掉，合併不會帶回來；0＝只留今天和上週', () => {
    const now = Date.now(), day = n => lib.addDaysToDate(today(), -n), last = lib.weekRangeFor(lib.localDateStr()).start;
    const week = n => ({ start: lib.addDaysToDate(last, -7 * n), at: 1 });
    const make = v => {
        const c = keep(lib.normalizeCatalog(null), v);
        for (const n of [0, 1, 3, 4, 7, 8]) c.process[lib.processKey(day(n), 'x')] = { day: day(n), taskId: 'x', title: 'x', text: 't' + n, at: 1 };
        c.weekly = { cur: week(0), ...Object.fromEntries([1, 2, 3, 6, 7].map(n => ['w_' + week(n).start, week(n)])) };
        return c;
    };
    const left = c => [Object.values(c.process).map(p => p.text), Object.keys(c.weekly).length];
    for (const [v, days, weeks] of [[{}, ['t0', 't1', 't3'], 3], [{ keepDays: 0, keepWeeks: 0 }, ['t0'], 1], [{ keepDays: 7, keepWeeks: 7 }, ['t0', 't1', 't3', 't4', 't7'], 5]]) {
        const c = make(v);
        lib.pruneHistory(c, now);
        assert.deepEqual(plain(left(c)), [days, weeks]);
    }
    const st = catalog => ({ tasks: [], tags: [], overdueLossLog: [], deletedTasks: {}, catalog });
    const pruned = make({}); lib.pruneHistory(pruned, now);
    const merged = lib.mergeStates(lib.normalizeState(st(pruned)), lib.normalizeState(st(make({}))), now);
    assert.deepEqual(plain(left((merged.state || merged).catalog)), [['t0', 't1', 't3'], 3]);
});

test('週檢討：新的一週存進來，舊的留在歷史；重新產生舊週不蓋掉最新', () => {
    const app = mk('A'), last = lib.weekRangeFor(lib.localDateStr()).start, prev = lib.addDaysToDate(last, -7);
    const rep = (start, ai) => ({ start, end: lib.addDaysToDate(start, 6), ai, stats: { count: 1, items: [1] } });
    app._wrSave(rep(prev, '前一週'));
    app._wrSave(rep(last, '上週'));
    assert.equal(app._wrLoad().ai, '上週');
    assert.equal(app._wrLoad(prev).ai, '前一週');
    app._wrSave(rep(prev, '前一週重算'));
    assert.equal(app._wrLoad().ai, '上週');
    assert.equal(app._wrLoad(prev).ai, '前一週重算');
    assert.equal(app._wrLoad(prev).stats.items, undefined);
    assert.equal(app._wrLoad(lib.addDaysToDate(last, -14)), null);
});

test('日、週複製：只複製保留範圍內的；週一起的那週對到前一天開始的週檢討', () => {
    const app = mk('A', [T('x')]);
    app.sleepStatus = () => ({ day: today() });
    const copied = [];
    app._copyText = s => copied.push(s);
    app.copyDayLog(today());
    app.copyDayLog(lib.addDaysToDate(today(), 1));
    app.copyDayLog(lib.addDaysToDate(today(), -4));
    assert.equal(copied.length, 0);
    assert.equal(app.notifications.length, 3);
    type(app, app.tasks[0], '想法');
    app.copyDayLog(today());
    assert.match(copied[0], /\| x \| 想法 \|  \|/);
    const last = lib.weekRangeFor(lib.localDateStr());
    Object.assign(app.tasks[0], { completed: true, completedDate: last.start, completedAt: last.start + 'T10:00:00', actualTime: 40 });
    app.copyWeekReview(lib.addDaysToDate(last.start, 1));
    assert.match(copied[1], new RegExp(`週檢討 ${last.start}（日）～${last.end}（六）\n`));
    assert.match(copied[1], /完成任務 \| 1 個/);
});

test('過程不寫進 Obsidian 摘要', () => {
    const app = mk('A', [T('x')]);
    type(app, app.tasks[0], '私人想法');
    app._saveOutputToTask(app.tasks[0], '公開產出');
    const md = lib.buildDigestMarkdown({ tasks: app.tasks, catalog: app.catalog, overdueLossLog: [] }, lib.localDateStr(), Date.now(), 'A');
    assert.match(md, /公開產出/);
    assert.doesNotMatch(md, /私人想法/);
});
