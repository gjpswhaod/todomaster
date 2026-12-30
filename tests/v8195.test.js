// v8.19.5 block 以專注 25 分鐘計、準時標準、延後規則、取消完成、刪除復原、近 28 天
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const plain = x => JSON.parse(JSON.stringify(x));
const today = lib.localDateStr(), day = n => lib.addDaysToDate(today, n);
const T = (id, extra = {}) => ({ id, title: id, description: '', date: today, time: null, estimatedTime: '30min', blocks: null, completedBlocks: 0, blockTimes: [], category: 'career', taskType: 'goal', tags: [], recurring: null, groupId: null, completed: false, ...extra });
function mk(tasks) {
    const app = makeApp(lib, tasks);
    app.notes = [];
    return Object.assign(app, { deviceId: 'A', deletedTasks: {}, runningTaskId: null, updateUI: () => {}, checkSleepLock: () => {}, renderRewardBar: () => {}, openRewardModal(o) { this._rewardCtx = o; },
        startNextBlock: () => {}, showNotification(m, l) { this.notes.push(m); this.link = l; } });
}
const finish = (app, id, min = 25) => { app.updateTask(id, { ...app.buildCompletionUpdates(app.getTaskById(id)), actualTime: min }); app.grantBlockReward(id); };
const stats = app => { const r = app._collectStatsData('today'); return r.stats.tasks.map(t => [t.plannedTime, t.timeCtl.kind, t.timeBalance]); };

test('照規則專注 25 分鐘＝準時、收支 0；壓縮後與舊的壓縮資料結果相同', () => {
    const app = mk([T('a', { completed: true, completedDate: today, actualTime: 25 }), T('b', { estimatedTime: '30plus', blocks: 3, completed: true, completedDate: today, actualTime: 75 }),
        T('ten', { estimatedTime: '10min', completed: true, completedDate: today, actualTime: 10 })]);
    const want = [[25, 'ontime', 0], [75, 'ontime', 0], [10, 'ontime', 0]];
    assert.deepEqual(plain(stats(app)), want);
    app.compressCompletedTasks();
    assert.deepEqual(plain(stats(app)), want);
    app.tasks.forEach(t => { delete t.breakMin; });
    assert.deepEqual(plain(stats(app)), want);
});

test('子任務都是 10 分鐘的主任務沒有獎勵時間，不扣休息', () => {
    const c = { completed: true, completedDate: today };
    const app = mk([T('p', { ...c, actualTime: 30 }), ...['x', 'y', 'z'].map(id => T(id, { ...c, parentId: 'p', estimatedTime: '10min', actualTime: 10 }))]);
    assert.deepEqual(plain(stats(app)), [[30, 'ontime', 0]]);
});

test('計畫快照：block 拆成學業 25、放鬆 5；照做就不會被說排太滿', () => {
    const app = mk([T('a', { estimatedTime: '30plus', blocks: 8 })]);
    const { min } = app.planOfDay(today);
    assert.equal(min['學業'], 200); assert.equal(min['放鬆'], 40);
});

test('延後：已逾期才算，改日期、批次、按鈕結果一樣；提前調整、往前移不算', () => {
    const late = () => T('a', { date: day(-1), estimatedTime: '30plus', blocks: 2 });
    const kinds = [app => app.updateTask('a', { date: today }), app => app.applyBatchEdit(['a'], { dateMode: 'scheduled', date: today }), app => app.rescheduleOverdue([app.getTaskById('a')])];
    for (const move of kinds) {
        const app = mk([late()]);
        app.updateGroupTaskDates = () => {};
        move(app);
        assert.deepEqual(plain(app.overdueLossLog.map(x => [x.date, x.minutes, x.taskId])), [[day(-1), 60, 'a']]);
        Object.assign(app.getTaskById('a'), { completed: true, completedDate: today });
        assert.equal(lib.planStatusOf(app.getTaskById('a'), app.overdueLossLog).kind, 'late');
    }
    const app = mk([T('f', { date: day(3) }), T('t'), T('back', { date: day(-1) }), T('un', { date: day(-1) })]);
    app.updateTask('f', { date: day(5) });
    app.updateTask('t', { date: day(1) });
    app.updateTask('back', { date: day(-2) });
    app.updateTask('back', { title: '只改名稱' });
    assert.equal(app.overdueLossLog.length, 0);
    app.updateTask('un', { date: '9999-12-31' });
    assert.equal(app.overdueLossLog.length, 1);
});

test('取消完成：收回下一次、block 數、沒用掉的存摺；產出留著，再完成重新給', () => {
    const app = mk([T('a', { nextStepNotes: '寫好的產出', recurring: { enabled: true, interval: 1, mode: 'fixed', anchorDate: today } })]);
    const go = () => { finish(app, 'a'); app.createNextRecurringTask(app.getTaskById('a')); app._rewardSave(); };
    const see = () => { const s = app.rewardState(); return [app.tasks.length, s.dayCount, s.progress, lib.rewardBankTotal(s)]; };
    app.modals = 1;
    go();
    assert.deepEqual(see(), [2, 1, 1, 5]);
    app.uncompleteTask('a');
    assert.deepEqual(see(), [1, 0, 0, 0]);
    assert.equal(app.getTaskById('a').nextStepNotes, '寫好的產出');
    assert.match(app.notes.pop(), /收回 1 個 block、存摺 5 分鐘、下一次任務/);
    go();
    assert.deepEqual(see(), [2, 1, 1, 5]);
});

test('取消完成：下一次已經改過就留著；存摺已用掉就不倒扣', () => {
    const app = mk([T('a', { recurring: { enabled: true, interval: 1, mode: 'fixed', anchorDate: today } })]);
    finish(app, 'a'); app.createNextRecurringTask(app.getTaskById('a')); app._rewardSave();
    app.tasks[1].description = '補了備註';
    const dev = app._rewardDev(); dev.outMin += 5; app._saveRewardDev(dev);
    app.uncompleteTask('a');
    assert.equal(app.tasks.length, 2);
    assert.equal(lib.rewardBankTotal(app.rewardState()), 0);
});

test('取消完成：重複次數做滿的迴圈退回一次', () => {
    const app = mk([T('a', { recurring: { enabled: true, interval: 1, mode: 'fixed', anchorDate: today, repeatCount: 2, completedCount: 1 } })]);
    finish(app, 'a'); app.createNextRecurringTask(app.getTaskById('a'));
    assert.equal(app.getTaskById('a').recurring.completedCount, 2);
    app.uncompleteTask('a');
    assert.deepEqual([app.getTaskById('a').recurring.completedCount, app.getTaskById('a').recurringCreated], [1, false]);
});

test('取消完成（多 block）：逐段做的退最後一段；一次勾完的退回原本的段數', () => {
    const app = mk([T('m', { estimatedTime: '30plus', blocks: 2 }), T('w', { estimatedTime: '30plus', blocks: 3 })]);
    app.updateTask('m', { completedBlocks: 1, blockTimes: [25], actualTime: 25 }); app.grantBlockReward('m');
    app.updateTask('m', { completed: true, completedBlocks: 2, blockTimes: [25, 30], actualTime: 55 }); app.grantBlockReward('m');
    app.uncompleteTask('m');
    let t = app.getTaskById('m');
    assert.deepEqual([t.completed, t.completedBlocks, t.actualTime, t.rewardUnits, app.rewardState().dayCount], [false, 1, 25, 1, 1]);
    finish(app, 'w', 80);
    app.uncompleteTask('w');
    t = app.getTaskById('w');
    assert.deepEqual([t.completedBlocks, t.actualTime, t.rewardUnits, app.rewardState().dayCount], [0, 80, 0, 1]);
});

test('取消完成：別台裝置領的 block 也退得掉', () => {
    const app = mk([T('a')]);
    finish(app, 'a');
    app.deviceId = 'B';
    app.uncompleteTask('a');
    assert.deepEqual([app.rewardState().dayCount, app.rewardState().total], [0, 0]);
});

test('刪除可復原：子任務一起回來、刪除標記作廢；單獨刪子任務也能復原用時', () => {
    const app = mk([T('p', { actualTime: 20 }), T('s', { parentId: 'p', completed: true, actualTime: 20 })]);
    app.deleteWithUndo('p');
    assert.equal(app.tasks.length, 0);
    app.deletedTasks.p = 1;
    app.link.action();
    assert.deepEqual(plain(app.tasks.map(t => t.id)), ['p', 's']);
    assert.equal(app.deletedTasks.p, undefined);
    app.deleteWithUndo('s');
    assert.equal(app.getTaskById('p').actualTime || 0, 0);
    app.link.action();
    assert.equal(app.getTaskById('p').actualTime, 20);
});

test('近 28 天：四週，不超過清除天數', () => {
    const app = mk([]);
    assert.equal(app._statsRange('month').startDateStr, day(-27));
    const html = fs.readFileSync(path.join(__dirname, '..', 'TodoMaster.html'), 'utf8');
    assert.match(html, /id="monthStatsBtn">近 28 天</);
});
