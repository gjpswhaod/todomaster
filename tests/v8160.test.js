// v8.16.0 子任務排序與自動完成主任務、每段紀錄、睡眠時段豁免編輯
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const plain = x => JSON.parse(JSON.stringify(x));
const T = (id, extra = {}) => ({ id, title: id, date: '2099-01-05', time: null, estimatedTime: '30min', blocks: null, category: 'career', taskType: 'goal', tags: [], completed: false, ...extra });
const sub = (id, parentId, extra = {}) => T(id, { parentId, date: '', ...extra });
function mk(tasks) {
    const app = makeApp(lib, tasks);
    return Object.assign(app, { deviceId: 'A', runningTaskId: null, checkSleepLock: () => {}, renderRewardBar: () => {}, openRewardModal: () => {} });
}
const done = (app, id, min) => { app.updateTask(id, { completed: true, actualTime: min }); app.adjustParentActual(app.getTaskById(app.getTaskById(id).parentId), min); };

test('新增的子任務排在最下面：既有 order 比任務總數大時也一樣', () => {
    const app = mk([T('p'), sub('a', 'p', { order: 40 }), sub('b', 'p', { order: 41 })]);
    app.addTask(sub('c', 'p'));
    app.addTask(sub('d', 'p'));
    assert.deepEqual(plain(app.getSubtasks('p').map(s => s.title)), ['a', 'b', 'c', 'd']);
    app.tasks.find(t => t.title === 'a').order = undefined;   // 舊資料沒有 order
    app.addTask(sub('e', 'p'));
    assert.equal(app.getSubtasks('p').pop().title, 'e');
});

test('完成主任務：完成時間＝最後一個子任務做完的時間；還有子任務沒做完就不動', () => {
    const at = '2026-12-20T15:30:00.000Z';
    const app = mk([T('p', { estimatedTime: '30plus', blocks: 3 }), sub('a', 'p', { completed: true, completedAt: at }), sub('b', 'p')]);
    assert.equal(app.finishParentTask('p'), false);
    app.updateTask('b', { completed: true, completedAt: '2026-12-20T14:00:00.000Z' });
    assert.equal(app.finishParentTask('p'), true);
    const p = app.getTaskById('p');
    assert.equal(p.completed, true);
    assert.equal(p.completedAt, at);
    assert.equal(p.completedBlocks, 3);
});

test('每段紀錄：多 block 逐段記預計／實際／開始／完成；取消一段就移掉；事後改用時跟著改', () => {
    const app = mk([T('m', { estimatedTime: '30plus', blocks: 3 })]);
    const since = Date.now() - 3600000;
    app.catalog.run = { cur: { taskId: 'm', since, at: 1 } };
    const at0 = new Date(since + 1500000).toISOString();
    app.updateTask('m', { completedBlocks: 1, blockTimes: [25], blockAt: [at0], actualTime: 25 });
    app.updateTask('m', { completedBlocks: 2, blockTimes: [25, 40], blockAt: [at0, new Date().toISOString()], actualTime: 65 });
    const log = () => plain(app.getTaskById('m').segLog);
    assert.deepEqual(log().map(x => [x.plan, x.actual]), [[30, 25], [30, 40]]);
    assert.equal(log()[0].start, new Date(since).toISOString());
    assert.equal(log()[1].start, at0);   // 沒有重新按 ▶️ → 從上一段做完算起
    app.setActualMinutes('m', 1, 35);
    assert.equal(log()[1].actual, 35);
    assert.equal(app.getTaskById('m').actualTime, 60);
    app.updateTask('m', { completedBlocks: 1, blockTimes: [25], blockAt: [at0], actualTime: 25 });
    assert.equal(log().length, 1);
});

test('每段紀錄：子任務各記一筆，壓縮主任務後仍留著；完成後改預計時間不影響紀錄', () => {
    const app = mk([T('p'), sub('a', 'p'), sub('b', 'p', { estimatedTime: '10min' })]);
    done(app, 'a', 20); done(app, 'b', 12);
    app.updateTask('a', { estimatedTime: '10min' });
    app.finishParentTask('p');
    app.purgeOldData = () => {};
    app.compressCompletedTasks();
    const p = app.getTaskById('p');
    assert.equal(p.compressed, true);
    assert.deepEqual(plain(p.segLog.map(x => [x.name, x.plan, x.actual])).sort(), [['a', 30, 20], ['b', 10, 12]]);
    assert.ok(p.segLog.every(x => x.at));
});

test('每日成果拆分：每段紀錄跟著各自的段走', () => {
    const y = '2026-12-20T04:00:00.000Z';
    const app = mk([T('m', { date: '2026-12-20', estimatedTime: '30plus', blocks: 3 })]);
    app.updateTask('m', { completedBlocks: 1, blockTimes: [25], blockAt: [y], actualTime: 25 });
    app.splitDoneSegments('2026-12-21');
    assert.deepEqual(plain(app.getTaskById('m_s0').segLog.map(x => x.actual)), [25]);
    assert.equal((app.getTaskById('m').segLog || []).length, 0);
});

test('睡眠時段：子任務都做完的主任務可以勾，沒做完的照樣擋', () => {
    const app = mk([T('p'), sub('a', 'p', { completed: true }), T('q'), sub('b', 'q'), T('x')]);
    app.sleepStatus = () => ({ quiet: true, locked: true, day: '2026-12-28' });
    assert.equal(app.sleepBlocks('p'), false);
    assert.equal(app.sleepBlocks('q'), true);
    assert.equal(app.sleepBlocks('b'), true);
    assert.equal(app.sleepBlocks('x'), true);
});

test('豁免編輯：列出這個睡眠日完成的每一段；改子任務用時，主任務總用時與收支一起改', () => {
    const app = mk([T('p'), sub('a', 'p'), sub('b', 'p'), T('x'), T('n', { estimatedTime: 'non-continuous' }),
        T('old', { completed: true, completedAt: '2026-01-01T04:00:00.000Z', actualTime: 5 })]);
    done(app, 'a', 20); done(app, 'b', 30);
    app.finishParentTask('p');
    app.updateTask('x', { completed: true, actualTime: 30 });
    app.updateTask('n', { completed: true });
    const rows = app.sleepEditRows(lib.sleepDayOf(Date.now()));
    assert.deepEqual(plain(rows.map(r => r.title)).sort(), ['p／a', 'p／b', 'x']);
    const before = app.getTaskById('p').timeBalance;
    assert.equal(app.setActualMinutes('a', null, 45), true);
    assert.equal(app.getTaskById('a').segLog[0].actual, 45);
    assert.equal(app.getTaskById('p').actualTime, 75);
    assert.equal(app.getTaskById('p').timeBalance, before - 25);
    assert.equal(app.setActualMinutes('a', null, NaN), false);
    assert.equal(app.setActualMinutes('a', null, -1), false);
});
