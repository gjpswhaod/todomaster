// v8.19.2：預設作息、卡片顏色的優先序、分類的預設作息、舊推測的一次性轉換
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const today = lib.localDateStr(), MIN = 60000;
const task = (id, x = {}) => ({ id, title: id, date: today, time: null, estimatedTime: '30min', blocks: null, category: 'career', taskType: 'goal', completed: false, ...x });
const sub = (id, parentId, x = {}) => task(id, { parentId, date: '', ...x });
const mk = tasks => {
    const app = makeApp(lib, tasks);
    app.renderTimeBar = app.renderTasks = app.renderRewardBar = app.updateUI = () => {};
    app.t = Date.now(); app._now = () => app.t;
    return app;
};
const color = k => lib.TIME_KIND_META[k].color;

test('沒指定 → 分類的預設作息；指定的優先；子任務沒設就看主任務；不再看名稱', () => {
    const k = (category, x) => lib.timeKindOf({ title: '回rp 運動', category, ...x });
    assert.deepEqual(['career', 'recharge', 'life', 'review', '不存在'].map(c => k(c)), ['學業', '放鬆', '生活', '復盤', '學業']);
    assert.equal(k('life', { timeKind: '輸出' }), '輸出');
    assert.equal(lib.timeKindOf({ category: 'career' }, { category: 'life', timeKind: '身體' }), '身體');
    assert.equal(lib.timeKindOf({ category: 'career', timeKind: '輸入' }, { category: 'life', timeKind: '身體' }), '輸入');
    assert.equal(lib.timeKindOf({ category: 'career' }, { category: 'life' }), '生活');
});

test('分類的預設作息可以改，自訂分類也有；亂填的退回預設', () => {
    lib.applyCategoryCatalog({ categories: { recharge: { kind: '輸入' }, life: { kind: '亂填' }, c_1: { label: '社團' }, c_2: { label: '寫作', kind: '輸出' } } });
    try {
        assert.deepEqual(['recharge', 'life', 'c_1', 'c_2'].map(c => lib.timeKindOf({ category: c })), ['輸入', '生活', '學業', '輸出']);
    } finally { lib.applyCategoryCatalog({}); }
});

test('卡片顏色：現在執行的作息 > 任務預設 > 分類預設', () => {
    const app = mk([task('A', { timeKind: '輸入' }), task('B')]);
    const c = id => app._taskColor(app.getTaskById(id));
    assert.deepEqual([c('A'), c('B')], [color('輸入'), color('學業')]);
    app._setRunning('A');
    app.t += 10 * MIN;
    const seg = lib.timeSegments(app.catalog.time, app.t).pop();
    assert.equal(seg.k, '輸入');
    assert.equal(app.editSegment(seg, seg.s, null, { k: '輸出', n: seg.n, w: '' }), '');   // 時間軸只改類別
    assert.deepEqual([app.timeNow().t, app.runningTaskId], ['A', 'A']);
    assert.deepEqual([c('A'), c('B')], [color('輸出'), color('學業')]);
    app._setRunning(null);
    assert.equal(c('A'), color('輸入'));
});

test('子任務在計時，主任務卡片跟著；別的子任務不變', () => {
    const app = mk([task('P'), sub('s1', 'P', { timeKind: '輸出' }), sub('s2', 'P')]);
    app._setRunning('s1');
    assert.deepEqual(['P', 's1', 's2'].map(id => app.kindNow(app.getTaskById(id))), ['輸出', '輸出', '學業']);
});

test('時間軸改成睡覺或改了名稱 → 不再算這個任務，任務停止', () => {
    for (const v of [{ k: '睡覺', n: 'A' }, { k: '娛樂', n: '滑手機' }]) {
        const app = mk([task('A')]);
        app._setRunning('A'); app.t += 10 * MIN;
        const seg = lib.timeSegments(app.catalog.time, app.t).pop();
        app.editSegment(seg, seg.s, null, { w: '', ...v });
        assert.deepEqual([app.runningTaskId, app.timeNow().k, app.timeNow().t], [null, v.k, undefined]);
    }
});

test('執行中改預設作息或分類 → 正在計時的這段跟著改；另外指定過的不動', () => {
    const app = mk([task('A')]);
    app._setRunning('A'); app.t += 10 * MIN;
    app.updateTask('A', { timeKind: '輸入' });
    assert.equal(app.timeNow().k, '輸入');
    app.updateTask('A', { timeKind: null, category: 'life' });
    assert.equal(app.timeNow().k, '生活');
    const seg = lib.timeSegments(app.catalog.time, app.t).pop();
    app.editSegment(seg, seg.s, null, { k: '身體', n: seg.n, w: '' });
    app.updateTask('A', { timeKind: '輸入' });
    assert.equal(app.timeNow().k, '身體');
});

test('做完一個 block 後沿用現在的作息', () => {
    const app = mk([task('A', { estimatedTime: '30plus', blocks: 3, completedBlocks: 0 })]);
    app._setRunning('A'); app.t += 30 * MIN;
    const seg = lib.timeSegments(app.catalog.time, app.t).pop();
    app.editSegment(seg, seg.s, null, { k: '輸出', n: seg.n, w: '' });
    app.t += MIN;
    app.updateTask('A', { completedBlocks: 1 });
    assert.deepEqual([app.timeNow().k, app.timeNow().t], ['輸出', 'A']);
});

test('一次性轉換：推測和分類不同的才寫入；已指定、已完成的不動；只做一次', () => {
    const app = mk([sub('s', 'Y', { title: '暖身' }), task('Y', { title: '運動', category: 'life' }), task('R', { title: '回rp', category: 'recharge', groupId: lib.REWARD_GROUP_ID }),
        task('W', { title: '洗衣服', category: 'life' }), task('X', { title: '運動', category: 'life', timeKind: '放鬆' }), task('D', { title: '運動', category: 'life', completed: true, completedAt: new Date().toISOString() })]);
    assert.equal(app.seedKinds(), 2);
    assert.deepEqual(['s', 'Y', 'R', 'W', 'X', 'D'].map(id => app.getTaskById(id).timeKind), [undefined, '身體', '輸出', undefined, '放鬆', undefined]);
    assert.equal(app.timeKind(app.getTaskById('s')), '身體');
    app.tasks.push(task('N', { title: '跑步', category: 'life' }));
    assert.equal(app.seedKinds(), 0);
    assert.equal(app.getTaskById('N').timeKind, undefined);
});

test('有設同步：開 App 後還沒同步過就先不轉換', () => {
    const app = mk([task('Y', { title: '運動', category: 'life' })]);
    app._bootAt = 1000;
    app.cloud = { configured: true, state: 'idle', meta: { lastSyncedAt: 900 }, now: () => Date.now(), markDirty() {} };
    assert.equal(app.seedKinds(), 0);
    assert.ok(!app.catalog.prefs.kindSeed);
    app.cloud.meta.lastSyncedAt = 1100;
    assert.equal(app.seedKinds(), 1);
});
