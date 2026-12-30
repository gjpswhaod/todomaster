// v8.19.1：完成後切回普通版、取消安排、Toggl 顏色
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const plain = v => JSON.parse(JSON.stringify(v));
const today = lib.localDateStr(), ISO = new Date().toISOString();
const task = (id, x = {}) => ({ id, title: id, date: today, time: null, estimatedTime: '30min', blocks: null, category: 'career', taskType: 'goal', completed: false, ...x });
const sub = (id, parentId, x = {}) => task(id, { parentId, date: '', ...x });
const mk = tasks => { const app = makeApp(lib, tasks); app.renderTimeBar = app.renderTasks = app.renderRewardBar = () => {}; return app; };
const daily = (x = {}) => ({ enabled: true, interval: 1, mode: 'fixed', anchorDate: today, ...x });
const recs = app => app.cancelledIn('2000-01-01', '2999-12-31');

test('完成高強度／救命版 → 切回普通版並記下做的是哪一版；取消完成就清掉', () => {
    for (const lv of ['high', 'min']) {
        const app = mk([task('A', { intensityEnabled: true, intensity: lv, variants: {} })]);
        app.updateTask('A', { completed: true });
        assert.deepEqual([app.tasks[0].intensity, app.tasks[0].doneIntensity], ['normal', lv]);
        app.updateTask('A', { completed: false });
        assert.deepEqual([app.tasks[0].intensity, app.tasks[0].doneIntensity], ['normal', undefined]);
    }
});

test('獎勵任務用完切回普通版', () => {
    const app = mk([task('R', { groupId: lib.REWARD_GROUP_ID, intensityEnabled: true, intensity: 'high' })]);
    app._rewardRun = { s: Date.now() - 60000, min: 5, title: 'R', rewardId: 'R' };
    app._rewardFinishLog();
    assert.equal(app.getTaskById('R').intensity, 'normal');
});

test('取消安排：要有理由；固定行程、獎勵、已完成的不能取消', () => {
    const app = mk([task('A'), task('C', { completed: true }), task('G', { gcal: { id: 'x' } }), task('R', { groupId: lib.REWARD_GROUP_ID })]);
    assert.equal(app.cancelTask('A', { reason: '  ' }), false);
    for (const id of ['C', 'G', 'R']) assert.equal(app.cancelTask(id, { reason: 'x' }), false, id);
    assert.equal(app.tasks.length, 4);
});

test('全部取消：離開排程、另記一筆，不算完成；還原後回到原樣、刪除標記作廢', () => {
    const app = mk([task('A', { time: '14:00', estimatedTime: '30plus', blocks: 3, completedBlocks: 1, blockAt: [ISO] }), sub('s1', 'A', { completed: true, completedAt: ISO }), sub('s2', 'A')]);
    const before = plain(app.tasks);
    assert.equal(app.cancelTask('A', { reason: ' 改方向 ' }), true);
    assert.equal(app.tasks.length, 0);
    const [r] = recs(app);
    assert.deepEqual([r.kind, r.min, r.reason, r.date, r.time, r.day], ['all', 90, '改方向', today, '14:00', today]);
    assert.ok(app.deletedTasks.A);
    assert.equal(app.restoreCancelled(r.key), true);
    const strip = l => l.map(({ updatedAt, orderAt, ...t }) => t);
    assert.deepEqual(strip(plain(app.tasks)), strip(before));
    assert.equal(app.deletedTasks.A, undefined);
    assert.equal(recs(app).length, 0);
    assert.equal(app.restoreCancelled(r.key), false);
});

test('未做取消（block）：做過的算完成，只記沒做的時間', () => {
    const app = mk([task('A', { estimatedTime: '30plus', blocks: 4, completedBlocks: 2, blockTimes: [30, 25], blockAt: [ISO, ISO], actualTime: 55 })]);
    assert.equal(app.cancelTask('A', { kind: 'rest', reason: '累' }), true);
    const [t] = app.tasks, [r] = recs(app);
    assert.deepEqual([t.completed, t.blocks, t.completedBlocks, t.actualTime, t.timeBalance], [true, 2, 2, 55, -5]);
    assert.deepEqual([r.min, r.kept], [60, 60]);
    const one = mk([task('A', { estimatedTime: '30plus', blocks: 2, completedBlocks: 1, blockTimes: [30], blockAt: [ISO], actualTime: 30 })]);
    one.cancelTask('A', { kind: 'rest', reason: '累' });
    assert.deepEqual([one.tasks[0].estimatedTime, one.tasks[0].completed, lib.getTaskPlannedMinutes(one.tasks[0])], ['30min', true, 30]);
});

test('未做取消（子任務）：只拿掉沒做的；什麼都沒做時不能用', () => {
    const app = mk([task('A', { estimatedTime: '30plus', blocks: 3 }), sub('s1', 'A', { completed: true, completedAt: ISO, actualTime: 20 }), sub('s2', 'A'), sub('s3', 'A')]);
    assert.equal(app.cancelTask('A', { kind: 'rest', reason: 'x' }), true);
    assert.deepEqual(app.tasks.map(t => [t.id, t.completed]).sort().join(), 'A,true,s1,true');
    assert.equal(recs(app)[0].min, 60);
    assert.equal(mk([task('B')]).cancelTask('B', { kind: 'rest', reason: 'x' }), false);
});

test('迴圈：取消這次照樣排下一次，但不算進重複次數；勾停止就不排', () => {
    const app = mk([task('A', { recurring: daily({ repeatCount: 2 }) })]);
    app.cancelTask('A', { reason: 'x' });
    let [n] = app.tasks;
    assert.deepEqual([app.tasks.length, n.date, n.recurring.completedCount, n.recurring.skipped], [1, lib.addDaysToDate(today, 1), 1, 1]);
    app.updateTask(n.id, { completed: true }); app.createNextRecurringTask(n);      // 第 1 次真的做
    n = app.tasks.find(t => !t.completed);
    assert.ok(n, '取消不佔次數，還要再做一次');
    app.updateTask(n.id, { completed: true }); app.createNextRecurringTask(n);      // 第 2 次
    assert.equal(app.tasks.filter(t => !t.completed).length, 0);
    const stop = mk([task('A', { recurring: daily() })]);
    stop.cancelTask('A', { reason: 'x', stop: true });
    assert.equal(stop.tasks.length, 0);
});

test('迴圈未做取消：下一次照原本大小；還原全部取消時次數扣回來、不重複建立', () => {
    const app = mk([task('A', { estimatedTime: '30plus', blocks: 3, completedBlocks: 1, blockAt: [ISO], blockTimes: [30], recurring: daily() })]);
    app.cancelTask('A', { kind: 'rest', reason: 'x' });
    assert.equal(app.tasks.find(t => !t.completed).blocks, 3);
    const b = mk([task('B', { recurring: daily() })]);
    b.cancelTask('B', { reason: 'x' });
    b.restoreCancelled(recs(b)[0].key);
    assert.deepEqual([b.tasks.length, b.tasks.find(t => t.id !== 'B').recurring.skipped, b.getTaskById('B').recurringCreated], [2, 0, true]);
});

test('正在執行的任務被取消 → 停止執行與計時', () => {
    const app = mk([task('A')]);
    app._setRunning('A');
    app.cancelTask('A', { reason: 'x' });
    assert.equal(app.runningTaskId, null);
    assert.ok(!(app.timeNow() || {}).k);
});

test('取消紀錄隨同步合併，舊的只留紀錄', () => {
    const a = mk([task('A')]), b = mk([task('B')]);
    a.cancelTask('A', { reason: 'a' }); b.cancelTask('B', { reason: 'b' });
    const m = lib.mergeCatalog(plain(a.catalog), plain(b.catalog), Date.now());
    assert.equal(Object.keys(m.cancel).length, 2);
    const key = recs(a)[0].key;
    a.catalog.cancel[key].at -= 30 * 86400000;
    a._trimCancelled();
    assert.equal(a.catalog.cancel[key].snap, undefined);
    assert.equal(a.catalog.cancel[key].reason, 'a');
});
