// v8.19.3：過去一律畫實際、停下的任務累計用時、卡片顏色濃度
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const plain = v => JSON.parse(JSON.stringify(v));
const MIN = 60000, DAY = '2026-12-28', T0 = lib.dayMs(DAY) + 9 * 60 * MIN;
const task = (id, x = {}) => ({ id, title: id, date: DAY, time: null, estimatedTime: '30min', blocks: null, category: 'career', taskType: 'goal', completed: false, tags: [], ...x });
const mk = tasks => {
    const app = makeApp(lib, tasks);
    app.renderTimeBar = app.renderTasks = app.renderRewardBar = app.updateUI = app._renderSlipAsk = () => {};
    app.t = T0; app._now = () => app.t;
    app.sleepStatus = () => ({ quiet: false, locked: false, day: DAY });
    app.wait = m => { app.t += m * MIN; return app; };
    app.g = id => app.getTaskById(id);
    app.use = id => [app.g(id).actualTime ?? null, app.g(id).timeIn ?? null, app.g(id).completed];
    return app;
};
const at = app => new Date(app.t).toISOString();

test('切換任務：計時加進原任務的實際用時，不標完成；回來再做只補差額', () => {
    const app = mk([task('A'), task('B')]);
    app._setRunning('A'); app.wait(12)._setRunning('B');
    assert.deepEqual(app.use('A'), [12, 12, false]);
    app.wait(5)._setRunning('A');
    assert.deepEqual(app.use('B'), [5, 5, false]);
    app.wait(8)._setRunning(null);
    assert.deepEqual(app.use('A'), [20, 20, false]);
    app.startRoutine('生活');
    assert.deepEqual(app.use('A'), [20, 20, false]);
});

test('手動填的用時保留，之後的計時接著加', () => {
    const app = mk([task('A')]);
    app._setRunning('A'); app.wait(10)._setRunning(null);
    app.updateTask('A', { actualTime: 25 });
    app._setRunning('A'); app.wait(6)._setRunning(null);
    assert.equal(app.g('A').actualTime, 31);
    app.updateTask('A', { actualTime: 31, title: 'A2' });   // 編輯視窗存檔但沒改用時
    app._setRunning('A'); app.wait(4)._setRunning(null);
    assert.equal(app.g('A').actualTime, 35);
});

test('完成：同步停止計時，用時以填的為準，不重複加', () => {
    const app = mk([task('A'), task('B')]);
    app._setRunning('A'); app.wait(12)._setRunning('B'); app.wait(5)._setRunning('A'); app.wait(8);
    app.updateTask('A', { completed: true, actualTime: 21 });
    assert.equal(app.timeNow().k, '');
    app.wait(3)._setRunning('B'); app.wait(3)._setRunning(null);
    assert.equal(app.g('A').actualTime, 21);
    app.updateTask('A', { completed: false });
    app._setRunning('A'); app.wait(7)._setRunning(null);
    assert.equal(app.g('A').actualTime, 28);
});

test('多 block：做完的段不受影響，下一段的零星計時另外累計', () => {
    const app = mk([task('A', { estimatedTime: '30plus', blocks: 3, completedBlocks: 0 })]);
    app._setRunning('A'); app.wait(28);
    app.updateTask('A', { completedBlocks: 1, blockTimes: [28], blockAt: [at(app)], actualTime: app._actualWith(app.g('A'), 28) });
    app.wait(9)._setRunning(null);
    assert.deepEqual(app.use('A'), [37, 9, false]);
    app._setRunning('A'); app.wait(20);
    assert.equal(app.trackedMinutes(app.g('A')), 29);
    app.updateTask('A', { completedBlocks: 2, blockTimes: [28, 29], blockAt: [...app.g('A').blockAt, at(app)], actualTime: app._actualWith(app.g('A'), 29) });
    assert.deepEqual(app.use('A'), [57, null, false]);
    // 填的分鐘剛好等於已累計的 → 也要歸零
    app.wait(10)._setRunning(null);
    app.updateTask('A', { completedBlocks: 3, blockAt: [...app.g('A').blockAt, at(app)], actualTime: app._actualWith(app.g('A'), 10) });
    assert.deepEqual(app.use('A').slice(0, 2), [67, null]);
});

test('滑走切掉的時間從用時扣回來；完成的不動', () => {
    const app = mk([task('A'), task('B')]);
    app._setRunning('A'); app.wait(40)._setRunning('B');
    assert.equal(app.g('A').actualTime, 40);
    app.answerSlip(lib.pendingSlips(app.catalog.time, app.t)[0].id, 15, '通知');
    assert.equal(app.g('A').actualTime, 25);
});

test('獎勵、課程、非連續任務不累計', () => {
    const app = mk([task('R', { groupId: lib.REWARD_GROUP_ID }), task('N', { estimatedTime: 'non-continuous' }), task('A')]);
    for (const id of ['R', 'N']) { app._setRunning(id); app.wait(10)._setRunning('A'); app.wait(1); }
    assert.equal(app.g('R').actualTime ?? null, null);
    assert.equal(app.g('N').actualTime ?? null, null);
});

test('過去只畫實際：沒做的計畫不畫、進行中的從現在開始、計時蓋到的完成任務不重複畫', () => {
    const app = mk([]);
    app._clockColor = () => '#000';
    app._track({ k: '學業', t: 'A', n: 'A' }); app.wait(60);   // 09:00–10:00
    const blk = (id, start, end, x = {}) => ({ t: task(id, x), start, end, dur: end - start, label: id });
    const timed = [blk('未做', 480, 510), blk('蓋到', 540, 600, { completed: true }), blk('沒計時', 420, 450, { completed: true }), blk('進行中', 580, 640), blk('之後', 700, 730)];
    const busy = [{ kind: 'meal', meal: 'breakfast', start: 450, end: 480 }, { kind: 'fixed', start: 540, end: 660, task: task('課') }];
    const r = app._realBlocks(DAY, 600, { busy, timed });
    assert.deepEqual(plain(r.past.map(x => [x.name, x.start, x.end])), [['A', 540, 600], ['沒計時', 420, 450]]);
    assert.deepEqual(plain(r.timed.map(x => [x.label, x.start, x.end])), [['進行中', 600, 640], ['之後', 700, 730]]);
    assert.deepEqual(plain(r.busy.map(x => [x.kind, x.from ?? null])), [['meal', null], ['fixed', 600]]);
    // 完全沒有計時的日子：沒做的計畫一樣不畫
    assert.deepEqual(plain(app._realBlocks('2026-12-20', 1440, { busy: [], timed }).past.map(x => x.name)), ['蓋到', '沒計時']);
    assert.equal(app._realBlocks('2026-12-20', 1440, { busy: [], timed }).timed.length, 0);
});
