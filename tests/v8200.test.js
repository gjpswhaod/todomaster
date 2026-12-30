// v8.20.0 週日開頭、清單順序＝下一個、拖曳同一套檢查、存摺放不下的部分馬上用、完成視窗的獎勵按鈕、沒做的計畫
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const plain = x => JSON.parse(JSON.stringify(x));
const today = lib.localDateStr(), D = '2099-12-01';
const T = (id, extra = {}) => ({ id, title: id, description: '', date: today, time: null, estimatedTime: '30min', blocks: null, completedBlocks: 0, blockTimes: [], category: 'career', taskType: 'goal', tags: [], recurring: null, groupId: null, completed: false, ...extra });
const mk = (tasks, extra = {}) => Object.assign(makeApp(lib, tasks), { deviceId: 'A', runningTaskId: null, renderRewardBar: () => {}, checkSleepLock: () => {}, sleepStatus: () => ({ quiet: false }), ...extra });
const bank = app => lib.computeRewardState(app.catalog.reward, today).bank.reduce((a, b) => a + b, 0);

test('下一個＝清單第一個能做的：置頂、有時刻的、沒時刻的；非連續不算', () => {
    const app = mk([T('no', { order: 0 }), T('late', { time: '23:50', order: 1 }), T('early', { time: '23:40', order: 2 }), T('loose', { time: '00:00', estimatedTime: 'non-continuous' }), T('pin', { pinned: 'top', order: 9 })],
        { currentFilter: 'all', searchQuery: '', showCompleted: true, sortMode: 'fixed' });
    assert.deepEqual(plain(app.upcomingTasks().map(t => t.id)), ['pin', 'early', 'late', 'no']);
    assert.equal(app.earliestTask().id, 'pin');
    assert.deepEqual(plain(app.getFilteredTasks().map(t => t.id).filter(id => id !== 'loose')), ['pin', 'early', 'late', 'no']);   // 鎖住拖曳（fixed）也是同一個順序
});

test('清單拖曳：落點和被推的任務都避開固定行程；只算不寫', () => {
    const ev = { ...T('ev', { date: D, time: '10:00', blocks: 2, estimatedTime: '30plus' }), gcal: { end: '11:00' } };
    const app = mk([T('a', { date: D, time: '09:00' }), T('b', { date: D, time: '09:30' }), ev, T('x', { date: D, time: '15:00' })]);
    const p = app._dropPlan(app.getTaskById('x'), D, { prevId: 'a' });
    assert.equal(p.time, '09:30');
    assert.deepEqual(plain(p.moves.map(m => [m.task.id, m.from, m.to])), [['b', '09:30', '11:00']]);
    assert.equal(app.getTaskById('b').time, '09:30');
});

test('清單拖曳：放到睡前（盥洗）排不下 → 改到最近的空檔；放回原位＝沒有變動', () => {
    const app = mk([T('a', { date: D, time: '22:30' }), T('x', { date: D, time: '15:00' })]);
    const p = app._dropPlan(app.getTaskById('x'), D, { prevId: 'a' });
    assert.deepEqual([p.time, p.bumped], ['21:30', true]);
    assert.equal(app._dropPlan(app.getTaskById('x'), D, { fallback: '15:00' }).same, true);
    const none = app._dropPlan(app.getTaskById('x'), D, {});
    assert.deepEqual([none.untimed, none.time], [true, null]);
});

test('月視圖改日期：保留原時刻，不對齊 15 分鐘', () => {
    const app = mk([T('x', { date: D, time: '15:07' })]);
    const p = app._viewDatePlan(app.tasks[0], '2099-12-02');
    assert.deepEqual([p.date, p.time], ['2099-12-02', '15:07']);
});

test('重疊檢查：只算未完成、有時刻的一般任務；剛好相接不算', () => {
    const list = [T('a', { time: '10:00' }), T('b', { time: '10:30' }), T('c', { time: '10:10', completed: true }), T('d', { time: '10:15', estimatedTime: 'non-continuous' })];
    assert.deepEqual(plain(lib.overlappingTasks(list, today, '10:15', 30, 'x').map(t => t.id)), ['a', 'b']);
    assert.deepEqual(plain(lib.overlappingTasks(list, today, '11:00', 30, 'x')), []);
});

test('存摺只放得下一部分：存滿，剩下的馬上用；取消完成只收回存進去的', () => {
    const app = mk([T('a', { completed: true, rewardUnits: 1, rewardLog: [{ u: 1, m: 10, day: today }] })]);
    const opened = [];
    app.openRewardModal = o => opened.push(o);
    app.catalog.reward = { d_A: { in5: 5, blocks: 4 } };
    assert.equal(bank(app), 25);
    app._rewardCtx = { mode: 'earn', minutes: 10, big: true, taskId: 'a' };
    app._rewardSave();
    assert.equal(bank(app), 30);
    assert.deepEqual([opened[0].minutes, opened[0].then], [5, 'use']);
    assert.deepEqual(plain(app.tasks[0].rewardLog), [{ u: 1, m: 5, day: today, saved: 1 }]);
    app.tasks[0].completed = false;
    app._undoReward(app.tasks[0], today);
    assert.equal(bank(app), 25);
});

test('這次完成會拿到的獎勵：block 5 分、第四個 10 分；10 分鐘任務湊滿才有；領過的不重複', () => {
    const app = mk([]);
    assert.equal(app._nextReward(T('a'), 1), 5);
    assert.equal(app._nextReward(T('a', { rewardUnits: 1 }), 1), 0);
    assert.equal(app._nextReward(T('m', { estimatedTime: '10min' }), 1), 0);
    app.catalog.reward = { d_A: { blocks: 3, minis: 3, miniLog: ['p', 'q', 'r'].map(id => ({ id, title: id, t: 1 })) } };
    assert.equal(app._nextReward(T('a'), 1), 10);
    assert.equal(app._nextReward(T('m', { estimatedTime: '10min' }), 1), 10);
});

test('時段已過還沒做的計畫列在 missed；做完的、還沒到的不列', () => {
    const app = mk([], { _trackDay: () => [], _clockColor: () => '#000' });
    app.catalog.reward = {};
    const x = (t, start, end) => ({ t, est: false, start, end, label: t.id });
    const r = app._realBlocks(today, 600, { busy: [], timed: [x(T('gone'), 500, 530), x(T('done', { completed: true }), 530, 560), x(T('now'), 590, 620)] });
    assert.deepEqual(plain(r.missed.map(m => m.t.id)), ['gone']);
    assert.deepEqual(plain(r.timed.map(m => m.t.id)), ['now']);
});

test('估時誤差與延後損失分開算', () => {
    const app = mk([T('a', { completed: true, completedDate: today, actualTime: 35 })]);
    app.overdueLossLog = [{ date: today, minutes: 60, taskId: 'z', taskTitle: 'z' }];
    const r = app._collectStatsData('today');
    assert.deepEqual([r.totalTimeBalance, r.totalLoss], [-10, 60]);
});
