// v8.23.1：10 秒內的空檔併入前一件、切出時段、時段已過還沒做的畫外圈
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
    app.renderTimeBar = app.renderTasks = app.renderRewardBar = app.updateUI = app._renderSlipAsk = app.showNotification = () => {};
    app.t = T0; app._now = () => app.t;
    app.sleepStatus = () => ({ quiet: false, locked: false, day: DAY });
    app.wait = ms => { app.t += ms; return app; };
    app.segs = () => plain(lib.timeSegments(app.catalog.time, app.t)).map(x => [x.k, x.t || x.n || '', (x.e - x.s) / SEC]);
    return app;
};
const finish = (app, id) => app.updateTask(id, { completed: true, actualTime: 1 });

test('完成任務後 10 秒內開始下一件：空檔併入剛完成的那件；11 秒照記未記錄', () => {
    for (const [gap, want] of [[10, [['學業', 'A', 610], ['生活', '', 60]]], [11, [['學業', 'A', 600], ['', '', 11], ['生活', '', 60]]]]) {
        const app = mk([task('A')]);
        app._setRunning('A'); app.wait(10 * MIN); finish(app, 'A');
        app.wait(gap * SEC).startRoutine('生活'); app.wait(MIN);
        assert.deepEqual(app.segs(), want);
    }
});

test('手動停止後換作息：同樣以 10 秒為界', () => {
    for (const [gap, n] of [[9, 2], [20, 3]]) {
        const app = mk([]);
        app.startRoutine('輸入'); app.wait(5 * MIN).stopTracking(); app.wait(gap * SEC).startRoutine('生活'); app.wait(MIN);
        assert.equal(app.segs().length, n);
        assert.equal(app.segs()[0][2], n === 2 ? 309 : 300);
    }
});

test('剛停下來、還沒開始下一件：維持沒在計時；短任務完成後馬上換也併', () => {
    const app = mk([task('A')]);
    app._setRunning('A'); app.wait(40 * SEC); finish(app, 'A'); app.wait(5 * SEC);
    assert.deepEqual(app.segs(), [['學業', 'A', 40], ['', '', 5]]);
    app.startRoutine('生活'); app.wait(MIN);
    assert.deepEqual(app.segs(), [['學業', 'A', 45], ['生活', '', 60]]);
});

test('以前留下的短空檔也併；兩段未記錄合起來超過 10 秒不併', () => {
    const ev = (...a) => Object.fromEntries(a.map(([s, k], i) => ['e' + i, { s: T0 + s * SEC, k, at: 1 }]));
    const run = t => plain(lib.timeSegments(t, T0 + 200 * SEC)).map(x => [x.k, (x.e - x.s) / SEC]);
    assert.deepEqual(run(ev([0, '學業'], [100, ''], [108, '生活'])), [['學業', 108], ['生活', 92]]);
    assert.deepEqual(run(ev([0, '學業'], [100, ''], [108, ''], [116, '生活'])), [['學業', 100], ['', 16], ['生活', 84]]);
});

test('切出時段：開頭、結尾、未記錄都只改那一段', () => {
    const app = mk([task('A')]);
    app._setRunning('A'); app.wait(40 * MIN)._setRunning(null); app.wait(60 * MIN).startRoutine('生活'); app.wait(MIN);
    assert.match(app.cutSegment(T0, T0 + 5 * MIN, { k: '?', n: '' }), /先選/);
    app.cutSegment(T0, T0 + 5 * MIN, { k: '輸入', n: '讀信' });
    app.cutSegment(T0 + 30 * MIN, T0 + 40 * MIN, { k: '娛樂', n: '' });
    app.cutSegment(T0 + 40 * MIN, T0 + 55 * MIN, { k: '身體', n: '' });
    assert.deepEqual(app.segs(), [['輸入', '讀信', 300], ['學業', 'A', 1500], ['娛樂', '', 600], ['身體', '', 900], ['', '', 2700], ['生活', '', 60]]);
    assert.equal(app.getTaskById('A').actualTime, 25);
});

test('從還在計時的那段切出結尾：任務繼續執行、接著計', () => {
    const app = mk([task('A')]);
    app._setRunning('A'); app.wait(30 * MIN);
    app.cutSegment(app.t - 10 * MIN, app.t, { k: '娛樂', n: '' }); app.wait(5 * MIN);
    assert.deepEqual(app.segs(), [['學業', 'A', 1200], ['娛樂', '', 600], ['學業', 'A', 300]]);
    assert.deepEqual([app.runningTaskId, app.timeNow().t], ['A', 'A']);
});
