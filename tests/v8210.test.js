// v8.21.0：插入計時（規劃、廁所）、計時到秒、停止前先問
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const plain = v => JSON.parse(JSON.stringify(v));
const SEC = 1000, MIN = 60000, DAY = '2026-12-28', T0 = lib.dayMs(DAY) + 9 * 60 * MIN;
const task = (id, x = {}) => ({ id, title: id, date: DAY, time: null, estimatedTime: '30min', blocks: null, category: 'career', taskType: 'goal', completed: false, tags: [], ...x });
const mk = tasks => {
    const app = makeApp(lib, tasks);
    app.renderTimeBar = app.renderTasks = app.renderRewardBar = app.updateUI = app._renderSlipAsk = () => {};
    app.t = T0; app._now = () => app.t;
    app.sleepStatus = () => ({ quiet: false, locked: false, day: DAY });
    app.wait = ms => { app.t += ms; return app; };
    app.segs = () => plain(lib.timeSegments(app.catalog.time, app.t)).map(x => [x.k, x.t || x.n || '', (x.e - x.s) / SEC]);
    return app;
};

test('廁所、規劃：任務照樣執行中，時間不算進任務用時，結束後接著計', () => {
    const app = mk([task('A')]);
    app._setRunning('A'); app.wait(10 * MIN).startBreak('廁所');
    assert.equal(app.runningTaskId, 'A');
    app.wait(95 * SEC).endBreak();
    app.wait(5 * MIN).startBreak('規劃');
    app.wait(3 * MIN).endBreak();
    app.wait(2 * MIN);
    assert.deepEqual(app.segs(), [['學業', 'A', 600], ['生活', '', 95], ['學業', 'A', 300], ['復盤', '', 180], ['學業', 'A', 120]]);
    assert.equal(app.timeRun().ms, 17 * MIN);
    app._setRunning(null);
    assert.equal(app.getTaskById('A').actualTime, 17);
});

test('短的插入也到秒照記；5 秒內結束＝按錯，不留紀錄', () => {
    const app = mk([task('A')]);
    app._setRunning('A'); app.wait(12 * SEC).startBreak('廁所');
    app.wait(3 * SEC).endBreak();
    assert.deepEqual(app.segs(), [['學業', 'A', 15]]);
    app.startBreak('廁所'); app.wait(8 * SEC).endBreak(); app.wait(SEC);
    assert.deepEqual(app.segs(), [['學業', 'A', 15], ['生活', '', 8], ['學業', 'A', 1]]);
});

test('規劃中途去廁所：結束後回到任務；作息中去廁所：回到作息', () => {
    const app = mk([task('A')]);
    app._setRunning('A'); app.wait(MIN).startBreak('規劃'); app.wait(MIN).startBreak('廁所'); app.wait(MIN).endBreak();
    assert.equal(app.timeNow().t, 'A');
    app.wait(MIN).startRoutine('輸入'); app.wait(MIN).startBreak('廁所'); app.wait(MIN).endBreak(); app.wait(MIN);
    assert.deepEqual([app.timeNow().k, app.timeNow().t], ['輸入', undefined]);
    assert.equal(app.timeRun().ms, 2 * MIN);
});

test('插入時完成任務或停止：不會回到已完成的任務', () => {
    const app = mk([task('A')]);
    app._setRunning('A'); app.wait(20 * MIN).startBreak('廁所'); app.wait(MIN);
    app.updateTask('A', { completed: true, actualTime: 20 });
    assert.deepEqual([app.timeNow().k, app.timeNow().i, app.timeNow().n], ['生活', 1, undefined]);
    app.wait(MIN).endBreak();
    assert.equal(app.timeNow().k, '');
    app._setRunning('A'); app.startBreak('廁所'); app.stopTracking();
    assert.deepEqual([app.runningTaskId, app.timeNow().k], [null, '']);
});

test('獎勵時間、沒在計時不能插入', () => {
    const app = mk([]);
    app.startBreak('廁所');
    assert.equal(app.segs().length, 0);
    app._track({ k: '放鬆', n: '休息', r: 1 }); app.wait(MIN).startBreak('廁所');
    assert.equal(app.timeNow().r, 1);
});

test('滑走詢問：去廁所時不問，整段結束才問一次，問最長的那截', () => {
    const app = mk([task('A'), task('B')]), ask = () => plain(lib.pendingSlips(app.catalog.time, app.t)).map(x => (x.e - x.s) / MIN);
    app._setRunning('A'); app.wait(30 * MIN).startBreak('廁所'); app.wait(2 * MIN);
    assert.deepEqual(ask(), []);
    app.endBreak(); app.wait(12 * MIN);
    assert.deepEqual(ask(), []);
    app._setRunning('B'); app.wait(MIN);
    assert.deepEqual(ask(), [30]);
    app.answerSlip(lib.pendingSlips(app.catalog.time, app.t)[0].id, 0);
    assert.deepEqual(ask(), []);
});

test('停止要先確認：按繼續就照計，按停止才停', async () => {
    const app = mk([task('A')]);
    const asks = [];
    lib.window.document = { querySelector: () => null };
    app.askConfirm = async o => { asks.push(o.text); return app.answer; };
    app._setRunning('A'); app.wait(25 * MIN + 3 * SEC);
    app.answer = false; await app.confirmStop();
    assert.equal(app.timeNow().t, 'A');
    app.answer = true; await app.confirmStop();
    assert.deepEqual([app.timeNow().k, app.runningTaskId], ['', null]);
    assert.match(asks[0], /25m03s/);
    await app.confirmStop();
    assert.equal(asks.length, 2);
});
