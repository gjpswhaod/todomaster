// v8.23.2：完成任務時已有別的計時就不自動開始下一個、未完成色塊的濃度設定
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const MIN = 60000, T0 = Date.now() - 60 * MIN;
const task = (id, x = {}) => ({ id, title: id, date: lib.localDateStr(), time: null, estimatedTime: '30min', blocks: null, completedBlocks: 0, blockTimes: [], category: 'career', taskType: 'goal', completed: false, tags: [], ...x });
const mk = (tasks, night = {}) => {
    const app = makeApp(lib, tasks);
    app.renderTimeBar = app.renderTasks = app.renderRewardBar = app._renderSlipAsk = app.checkSleepLock = app._askNotify = app._rewardCountdown = () => {};
    app.t = T0; app._now = () => app.t;
    app.sleepStatus = () => ({ quiet: false, locked: false, ...night });
    app.wait = m => { app.t += m * MIN; return app; };
    app.queued = 0;
    app.earliestTask = () => { app.queued++; return null; };   // 沒有下一個 → 直接走 startNextBlock
    app.started = 0;
    app.startNextBlock = () => { app.started++; };
    return app;
};
const now = app => { const { k, t, n } = app.timeNow(); return [k, t || n || '']; };

test('手動作息、別的任務、插入計時進行中：不開始下一個，也不停掉', () => {
    let app = mk([task('A'), task('B')]);
    app.startRoutine('生活', '早餐'); app.wait(5).updateTask('A', { completed: true });
    app._queueNext('A');
    assert.deepEqual([app.started, now(app)], [0, ['生活', '早餐']]);

    app = mk([task('A'), task('B')]);
    app._setRunning('B'); app.wait(5).updateTask('A', { completed: true });
    app._queueNext('A');
    assert.deepEqual([app.started, app.runningTaskId, now(app)], [0, 'B', ['學業', 'B']]);

    app = mk([task('A')]);
    app._setRunning('A'); app.wait(5).startBreak('規劃'); app.wait(5).updateTask('A', { completed: true });
    app._queueNext('A');
    assert.deepEqual([app.started, now(app)], [0, ['復盤', '規劃']]);
});

test('沒有別的計時、只有剛做完的那個任務、睡眠時段：照舊', () => {
    let app = mk([task('A')]);
    app._setRunning('A'); app.wait(30).updateTask('A', { completed: true });
    app._queueNext('A');
    assert.equal(app.started, 1);

    app = mk([task('A', { estimatedTime: '30plus', blocks: 2 })]);
    app._setRunning('A'); app.wait(30).updateTask('A', { completedBlocks: 1 });
    app._queueNext('A');
    assert.equal(app.started, 1);

    app = mk([task('A')], { quiet: true });
    app.startRoutine('生活'); app._queueNext('A');
    assert.equal(app.started, 1);
});

test('完成後先用獎勵：結束時回到原本的作息或任務接著計', () => {
    for (const [start, want] of [[a => a.startRoutine('輸入', '讀信'), ['輸入', '讀信']], [a => a._setRunning('B'), ['學業', 'B']]]) {
        const app = mk([task('A'), task('B')]);
        start(app); app.wait(10).updateTask('A', { completed: true });
        app._rewardCtx = { mode: 'earn', minutes: 5, taskId: 'A' };
        app._rewardUse();
        assert.ok(app.timeNow().r);
        app.wait(5)._rewardDone();
        assert.deepEqual([app.started, now(app)], [0, want]);
    }
    const app = mk([task('A')]);
    app._setRunning('A'); app.wait(10).updateTask('A', { completed: true });
    app._rewardCtx = { mode: 'earn', minutes: 5, taskId: 'A' };
    app._rewardUse(); app.wait(5)._rewardDone();
    assert.deepEqual([app.started, now(app)], [1, ['', '']]);
});

test('未完成色塊的濃度：預設 100、0–100、舊設定沒有這項也能用', () => {
    const { missedTint, ...old } = lib.THRESHOLD_DEFAULTS;
    assert.equal(missedTint, 100);
    assert.equal(lib.normalizeThresholds(old).missedTint, 100);
    assert.equal(lib.normalizeThresholds({ ...old, missedTint: 40 }).missedTint, 40);
    for (const bad of [-1, 101, 1.5, NaN]) assert.match(lib.thresholdError({ ...old, missedTint: bad }), /未完成/);
});
