// v8.14.0 過程逐筆紀錄、子任務執行、連續整天活動、全部重排先確認
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const plain = x => JSON.parse(JSON.stringify(x));
const today = () => lib.sleepDayOf(Date.now());
const T = (id, extra = {}) => ({ id, title: id, date: '2099-01-05', time: null, estimatedTime: '30min', blocks: null, category: 'career', taskType: 'goal', tags: [], completed: false, ...extra });
function mk(tasks) {
    const app = makeApp(lib, tasks);
    Object.assign(app, { deviceId: 'A', runningTaskId: null, checkSleepLock: () => {}, sleepBlocks: () => false, sleepStatus: () => ({ day: today() }), renderTasks: () => {} });
    return app;
}
const type = (app, task, text) => { const el = {}; app._bindProcess(el, task); el.value = text; el.oninput(); el.onblur(); };
const doneNow = { completed: true, completedAt: new Date().toISOString() };
const ev = (id, start, end, extra = {}) => T(id, { date: start, estimatedTime: 'non-continuous', gcal: { calendarId: 'c', ...(end ? { endDate: end } : {}) }, ...extra });

test('同一個任務每次輸入各一筆、有時間；繼續打字是同一筆；改其中一筆不影響其他', () => {
    const app = mk([T('x')]);
    const el = {};
    app._bindProcess(el, app.tasks[0]);
    el.value = '第'; el.oninput(); el.value = '第一筆'; el.oninput(); el.onblur();
    type(app, app.tasks[0], '第二筆');
    type(app, app.tasks[0], '   ');
    const list = () => plain(app._daySummary(today()).rows[0].procs);
    assert.deepEqual(list().map(p => p.text), ['第一筆', '第二筆']);
    assert.ok(list().every(p => p.ct && p.key.endsWith('_' + p.ct)));
    app._saveProcess(list()[0].key, '改過');
    assert.deepEqual(list().map(p => p.text), ['改過', '第二筆']);
});

test('過程歸給寫的時候那個 block；最後一個 block 之後寫的自成一列；舊格式照樣顯示、不標時間', () => {
    const day = '2026-12-28', t0 = new Date('2026-12-28T10:00:00').getTime(), m = 60000;
    const sleep = { d_A: { outputs: [{ at: t0 + 30 * m, day, task: 'x（Block 1/3）', text: 'O1', tid: 'x' }, { at: t0 + 60 * m, day, task: 'x（Block 2/3）', text: 'O2', tid: 'x' }], unlocks: [], edits: [], at: 1 } };
    const p = (n, text, taskId = 'x') => [`${day}_${taskId}_${t0 + n * m}`, { day, taskId, title: taskId, text, ct: t0 + n * m, at: t0 + 999 * m }];
    const rows = lib.buildSleepSummary(sleep, day, Object.fromEntries([p(5, 'a'), p(40, 'b'), p(45, 'c'), p(70, 'd'), [`${day}_old`, { day, taskId: 'old', title: 'old', text: '舊的', at: t0 }]])).rows;
    assert.deepEqual(plain(rows.map(r => [r.task, r.procs.map(x => x.text).join(), r.text])), [['old', '舊的', ''], ['x（Block 1/3）', 'a', 'O1'], ['x（Block 2/3）', 'b,c', 'O2'], ['x', 'd', '']]);
    const md = lib.sleepSummaryMarkdown({ rows, reasons: [] });
    assert.match(md, /\| old \| 舊的 \|/);
    assert.match(md, /10:40 b<br>10:45 c/);
});

test('子任務沒做完：當天一個子任務一列；全部做完：併成主任務一列；跨日移出的不併', () => {
    const app = mk([T('p'), T('a', { parentId: 'p' }), T('b', { parentId: 'p' })]);
    const [p, a, b] = app.tasks;
    type(app, a, 'a 想法'); app._saveOutputToTask(a, 'a 產出'); Object.assign(a, doneNow);
    type(app, b, 'b 想法');
    assert.deepEqual(plain(app._daySummary(today()).rows.map(r => r.task)), ['p／a', 'p／b']);
    app._saveOutputToTask(b, 'b 產出'); Object.assign(b, doneNow);
    const sum = app._daySummary(today());
    assert.deepEqual(plain(sum.rows.map(r => [r.task, r.parts.map(x => [x.name, x.procs[0].text, x.text])])), [['p', [['a', 'a 想法', 'a 產出'], ['b', 'b 想法', 'b 產出']]]]);
    assert.match(lib.sleepSummaryMarkdown(sum), /\| p \| 【a】<br>\d\d:\d\d a 想法<br>【b】<br>\d\d:\d\d b 想法 \| 【a】<br>a 產出<br>【b】<br>b 產出 \|/);
    p.splitFrom = 'z';
    assert.equal(app._daySummary(today()).rows.length, 2);
});

test('有子任務的主任務不能執行；執行中才加子任務 → 改執行第一個未完成的；只差勾主任務的跳過', () => {
    const app = mk([T('p', { date: lib.localDateStr() }), T('a', { parentId: 'p' }), T('b', { parentId: 'p' }), T('q', { date: lib.localDateStr() })]);
    app.toggleRunning('p');
    assert.equal(app.runningTaskId, null);
    app._setRunning('p', 123);
    app._runSubInstead();
    assert.deepEqual([app.runningTaskId, app.catalog.run.cur.since], ['a', 123]);
    Object.assign(app.tasks[1], doneNow); Object.assign(app.tasks[2], doneNow);
    assert.equal(app.earliestTask().id, 'q');
});

test('批次「標為完成」：子任務沒做完的主任務略過，做完的可以', () => {
    const app = mk([T('p'), T('a', { parentId: 'p' }), T('q'), T('c', { parentId: 'q', ...doneNow })]);
    assert.deepEqual(plain(app.applyBatchEdit(['p', 'q'], { done: 'done' })), { changed: 1, skipped: 1 });
    assert.deepEqual([app.getTaskById('p').completed, app.getTaskById('q').completed], [false, true]);
});

test('Google 整天活動：end.date 是隔天；連續好幾天才記 endDate；每天都算到、最後一天過完才逾期', () => {
    const e = (a, b) => ({ start: { date: a }, end: { date: b } });
    assert.equal(lib.gcalEventEndDate(e('2026-12-28', '2026-12-31')), '2026-12-30');
    assert.equal(lib.gcalEventEndDate(e('2026-12-28', '2026-12-29')), '');
    assert.equal(lib.gcalEventEndDate({ start: { dateTime: '2026-12-28T09:00:00' }, end: { dateTime: '2026-12-30T09:00:00' } }), '');
    const app = mk([]);
    app.gcalApply('primary', [{ id: 'e1', summary: '連假', ...e('2026-12-28', '2026-12-31') }], '2026-12-29', '2027-02-01', { category: 'life' });
    assert.deepEqual(['2026-12-27', '2026-12-28', '2026-12-30', '2026-12-31'].map(d => app._tasksOnDate(d).length), [0, 1, 1, 0]);
    assert.equal(lib.isTaskOverdue(app.tasks[0], new Date('2026-12-30T20:00:00')), false);
    assert.equal(lib.isTaskOverdue(app.tasks[0], new Date('2026-12-31T00:00:00')), true);
    app.gcalApply('primary', [], '2026-12-29', '2027-02-01', { category: 'life' });   // 進行中的活動在日曆上刪掉
    assert.equal(app.tasks.length, 0);
});

test('橫條：跨週分段、重疊分列', () => {
    const days = Array.from({ length: 7 }, (_, i) => lib.addDaysToDate('2026-12-28', i));
    const bars = plain(lib.layoutDayBars([ev('A', '2026-12-26', '2026-12-29'), ev('B', '2026-12-29', '2026-12-30'), ev('C', '2026-12-30'), ev('D', '2027-01-02', '2027-01-08'), ev('E', '2027-01-04')], days));
    assert.deepEqual(bars.map(b => [b.t.id, b.from, b.to, b.lane, b.prev, b.next]), [['A', 0, 1, 0, true, false], ['B', 1, 2, 1, false, false], ['C', 2, 2, 0, false, false], ['D', 5, 6, 0, false, true]]);
});

test('全部重新安排：先列出清單，按取消不動；單一任務的按鈕不問', () => {
    const app = mk([T('old', { date: '2026-01-01' }), T('old2', { date: '2026-01-02' })]);
    let msg = '';
    lib.window.confirm = m => { msg = m; return false; };
    app.rescheduleOverdue(app._overdueTasks(), { ask: true });
    assert.match(msg, /重新安排 2 項/); assert.match(msg, /old2 → (今天|明天)/);
    assert.equal(app.tasks[0].date, '2026-01-01');
    lib.window.confirm = () => true;
    app.rescheduleOverdue(app._overdueTasks(), { ask: true });
    assert.notEqual(app.tasks[0].date, '2026-01-01');
    lib.window.confirm = () => { throw new Error('不該問'); };
    app.tasks[0].date = '2026-01-01';
    app.rescheduleOverdue([app.tasks[0]]);
});
