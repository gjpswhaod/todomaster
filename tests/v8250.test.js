// v8.25.0：時間軸合併同作息的空白段、獎勵超時從存摺扣、規劃與廁所不寫名稱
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
    app.renderTimeBar = app.renderTasks = app.renderRewardBar = app.updateUI = app._renderSlipAsk = app._queueNext = () => {};
    app.notes = []; app.showNotification = m => app.notes.push(m);
    app.t = T0; app._now = () => app.t;
    app.sleepStatus = () => ({ quiet: false, locked: false, day: DAY });
    app.wait = ms => { app.t += ms; return app; };
    app.raw = () => lib.timeSegments(app.catalog.time, app.t);
    app.line = () => plain(lib.mergePlainSegments(app.raw())).map(x => [x.k, x.n || '', (x.e - x.s) / MIN]);
    return app;
};
const ev = (...a) => Object.fromEntries(a.map(([m, k, x], i) => ['e' + i, { s: T0 + m * MIN, k, at: 1, ...x }]));
const merged = (...a) => plain(lib.mergePlainSegments(lib.timeSegments(ev(...a), T0 + 60 * MIN)));

test('前後同作息、都沒有名稱 → 併成一段；有名稱、不同作息、中間有未記錄 → 不併', () => {
    const len = (...a) => merged(...a).map(x => [x.k, x.n || '', (x.e - x.s) / MIN]);
    assert.deepEqual(len([0, '生活'], [10, '生活'], [20, '生活'], [30, '復盤']), [['生活', '', 30], ['復盤', '', 30]]);
    assert.deepEqual(len([0, '生活', { n: '早餐' }], [10, '生活'], [20, '生活', { n: '盥洗' }]).length, 3);
    assert.deepEqual(len([0, '生活'], [10, ''], [20, '生活']).length, 3);
    assert.deepEqual(len([0, '學業', { t: 'A', n: 'A' }], [10, '學業']).length, 2);
    assert.deepEqual(len([0, '娛樂', { w: '通知' }], [10, '娛樂']).length, 2);
});

test('以前記的廁所、規劃也當空白；還在計時的段併進去仍是計時中', () => {
    const [x] = merged([0, '生活'], [10, '生活', { n: '廁所', i: 1 }]);
    assert.deepEqual([x.open, x.i, x.ids], [true, 0, ['e0', 'e1']]);
    assert.equal(merged([0, '復盤', { n: '規劃' }], [10, '復盤']).length, 2);   // 自己填的名稱不動
});

test('廁所、規劃：不寫名稱；連按兩次同一個不重複；累計時間不重複算', () => {
    const app = mk([task('A')]);
    app._setRunning('A'); app.wait(10 * MIN).startBreak('廁所'); app.wait(2 * MIN).startBreak('廁所'); app.wait(MIN).endBreak();
    app.wait(5 * MIN).startBreak('規劃'); app.wait(3 * MIN).endBreak(); app.wait(MIN);
    assert.deepEqual(app.line(), [['學業', 'A', 10], ['生活', '', 3], ['學業', 'A', 5], ['復盤', '', 3], ['學業', 'A', 1]]);
    assert.equal(app.timeRun().ms, 16 * MIN);
    app.startRoutine('生活'); app.wait(10 * MIN).startBreak('廁所'); app.wait(2 * MIN);
    assert.deepEqual(app.line().at(-1), ['生活', '', 12]);
    assert.equal(app.timeRun().ms, 2 * MIN);
    app.endBreak(); app.wait(MIN);
    assert.deepEqual(app.line().at(-1), ['生活', '', 13]);
});

test('改併起來的那段：整段一起改', () => {
    const app = mk([]);
    app.catalog.time = ev([0, '生活'], [10, '生活'], [20, '輸入']); app.t = T0 + 30 * MIN;
    const x = lib.mergePlainSegments(app.raw())[0];
    assert.equal(app.editSegment(x, x.s, x.e, { k: '身體', n: '散步', w: '' }), '');
    assert.deepEqual(app.line(), [['身體', '散步', 20], ['輸入', '', 10]]);
});

const withReward = (bank10, used, min = 5) => {
    const app = mk([]);
    app.catalog.reward = { d_other: { in10: bank10, at: 1 } };
    app._rewardRun = { s: app.t, min, title: '散步', mode: 'earn' };
    app._rewardCtx = { mode: 'earn', minutes: min };
    app.wait(used);
    app._rewardDone();
    return { bank: lib.computeRewardState(app.catalog.reward, DAY).bank.reduce((a, b) => a + b, 0), app };
};
test('獎勵超時：從存摺扣，扣到 0 為止；沒超過或不滿 1 分鐘不扣', () => {
    assert.equal(withReward(2, 5 * MIN).bank, 20);
    assert.equal(withReward(2, 5 * MIN + 59 * SEC).bank, 20);
    const { bank, app } = withReward(2, 12 * MIN);
    assert.equal(bank, 13);
    assert.match(app.notes.at(-1), /扣 7 分鐘（剩 13 分）/);
    assert.match(lib.rewardSpansOn(app.catalog.reward, DAY)[0].label, /超時從存摺扣 7 分鐘/);
    const empty = withReward(1, 25 * MIN);
    assert.equal(empty.bank, 0);
    empty.app._saveRewardDev({ ...empty.app._rewardDev(), in5: 1 });   // 之後存的不會被多扣
    assert.equal(lib.computeRewardState(empty.app.catalog.reward, DAY).bank[0], 5);
    assert.equal(withReward(0, 25 * MIN).app.notes.length, 0);
});

test('同一次獎勵補記兩次只扣一次', () => {
    const app = mk([]);
    app.catalog.reward = { d_other: { in10: 2, at: 1 } };
    assert.equal(app.logReward(T0, T0 + 10 * MIN, 5, 'x'), 5);
    assert.equal(app.logReward(T0, T0 + 12 * MIN, 5, 'x'), 0);
    assert.equal(lib.computeRewardState(app.catalog.reward, DAY).bank.reduce((a, b) => a + b, 0), 15);
});
