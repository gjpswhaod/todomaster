// v8.2.0：時間統計新定義、AI 週報統計、刪除群組／分類、批次修改、10 分鐘任務湊滿小獎勵
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const plain = x => JSON.parse(JSON.stringify(x));
const task = (id, extra = {}) => ({ id, title: id, date: lib.localDateStr(), time: null, estimatedTime: '30min', blocks: null, completedBlocks: 0, category: 'career', tags: [], completed: false, ...extra });

test('耗時控制：累積型 多累積／少做了；任務型 ±15% 內準時，超出浪費、少於節省', () => {
    assert.equal(lib.timeControlOf('accumulative', 30, 45).kind, 'more');
    assert.equal(lib.timeControlOf('accumulative', 30, 45).minutes, 15);
    assert.equal(lib.timeControlOf('accumulative', 30, 20).kind, 'less');
    assert.equal(lib.timeControlOf('accumulative', 30, 20).minutes, 10);
    assert.equal(lib.timeControlOf('goal', 60, 69).kind, 'ontime');   // +15% 剛好在容忍內
    assert.equal(lib.timeControlOf('goal', 60, 70).kind, 'waste');
    assert.equal(lib.timeControlOf('goal', 60, 50).kind, 'save');
    assert.equal(lib.timeControlOf('ahead', 60, 52).kind, 'ontime');  // 舊資料 ahead 視為任務型
    assert.equal(lib.timeBalanceOf('goal', 30, 40), -10);
    assert.equal(lib.timeBalanceOf('accumulative', 30, 40), 10);
});

test('計畫安排：早於排定日＝超前部署、晚於＝補做、同一天＝準時；逾期重排以原排定日為準', () => {
    assert.equal(lib.planStatusOf({ id: 'a', date: '2026-12-10', completedDate: '2026-12-08' }).kind, 'ahead');
    assert.equal(lib.planStatusOf({ id: 'a', date: '2026-12-10', completedDate: '2026-12-08' }).days, 2);
    assert.equal(lib.planStatusOf({ id: 'a', date: '2026-12-08', completedDate: '2026-12-10' }).kind, 'late');
    assert.equal(lib.planStatusOf({ id: 'a', date: '2026-12-08', completedDate: '2026-12-08' }).kind, 'ontime');
    assert.equal(lib.planStatusOf({ id: 'a', date: '9999-12-31', completedDate: '2026-12-08' }).kind, 'none');
    const loss = [{ taskId: 'r', date: '2026-12-05', minutes: 30 }];
    assert.equal(lib.planStatusOf({ id: 'r', date: '2026-12-08', completedDate: '2026-12-08' }, loss).kind, 'late');
});

test('週報範圍：任何一天都對應「上週日～週六」', () => {
    assert.deepEqual(plain(lib.weekRangeFor('2026-12-06')), { start: '2026-11-29', end: '2026-12-05' });   // 週日
    assert.deepEqual(plain(lib.weekRangeFor('2026-12-05')), { start: '2026-11-22', end: '2026-11-28' });   // 週六
    assert.deepEqual(plain(lib.weekRangeFor('2026-12-09')), { start: '2026-11-29', end: '2026-12-05' });   // 週三
});

test('週報統計：超時清單、補做、深夜完成、範圍外與子任務不算', () => {
    const at = (d, h) => new Date(`${d}T${String(h).padStart(2, '0')}:30:00`).toISOString();
    const tasks = [
        task('w', { completed: true, completedDate: '2026-12-01', completedAt: at('2026-12-01', 23), date: '2026-11-30', actualTime: 50 }),
        task('s', { completed: true, completedDate: '2026-12-02', completedAt: at('2026-12-02', 9), date: '2026-12-03', actualTime: 20 }),
        task('acc', { completed: true, taskType: 'accumulative', completedDate: '2026-12-02', completedAt: at('2026-12-02', 10), date: '2026-12-02', actualTime: 20 }),
        task('out', { completed: true, completedDate: '2026-12-06', actualTime: 99 }),
        task('sub', { completed: true, parentId: 'w', completedDate: '2026-12-01', actualTime: 99 }),
        task('nc', { completed: true, estimatedTime: 'non-continuous', completedDate: '2026-12-01' })
    ];
    const st = lib.buildWeeklyStats(tasks, [], '2026-11-29', '2026-12-05');
    assert.equal(st.count, 3);
    assert.equal(st.nonContinuous, 1);
    assert.deepEqual(plain(st.task.wasteList.map(i => i.title)), ['w']);
    assert.equal(st.task.waste, 20);
    assert.equal(st.task.save, 10);
    assert.equal(st.acc.less, 10);
    assert.equal(st.plan.late, 1);
    assert.equal(st.plan.ahead, 1);
    assert.equal(st.plan.ontime, 1);
    assert.equal(st.lateNight, 1);
    assert.equal(st.periods['晚上'].count, 1);
    assert.equal(st.periods['早上'].count, 2);
});

test('刪除群組：任務移出群組保留；獎勵群組不受影響；刪除自訂分類 → 改為事業', () => {
    const catalog = lib.normalizeCatalog({
        groups: { grp_a: { name: 'A', deleted: true, at: 2 }, [lib.REWARD_GROUP_ID]: { name: '獎勵任務', deleted: true, at: 2 } },
        categories: { c_x: { label: 'X', deleted: true, at: 2 } }
    });
    const out = plain(lib.applyCatalogToTasks([
        task('t1', { groupId: 'grp_a', groupName: 'A', groupOrder: 1, recurring: { enabled: true, interval: 3 }, category: 'c_x' }),
        task('t2', { groupId: lib.REWARD_GROUP_ID, groupName: '獎勵任務' })
    ], catalog));
    assert.equal(out[0].groupId, null);
    assert.equal(out[0].groupOrder, null);
    assert.equal(out[0].recurring.interval, 3);
    assert.equal(out[0].category, 'career');
    assert.equal(out[1].groupId, lib.REWARD_GROUP_ID);
});

test('批次修改：標籤加減、類型、日期與時刻、完成狀態；日曆活動與獎勵任務略過', () => {
    const app = makeApp(lib, [
        task('a', { tags: ['x', 'y'] }),
        task('b', { tags: ['y'] }),
        task('g', { gcal: { calendarId: 'c', eventId: 'e' } }),
        task('r', { groupId: lib.REWARD_GROUP_ID })
    ]);
    app.updateGroupTaskDates = () => {};
    const r = app.applyBatchEdit(['a', 'b', 'g', 'r'], {
        taskType: 'accumulative', addTags: ['z'], removeTags: ['y'],
        dateMode: 'scheduled', date: '2026-12-20', timeMode: 'set', time: '09:00', done: 'done'
    });
    assert.deepEqual(plain(r), { changed: 2, skipped: 2 });
    const a = app.getTaskById('a'), b = app.getTaskById('b');
    assert.deepEqual(plain(a.tags), ['x', 'z']);
    assert.deepEqual(plain(b.tags), ['z']);
    assert.equal(a.taskType, 'accumulative');
    assert.equal(a.date, '2026-12-20');
    assert.equal(a.time, '09:00');
    assert.equal(a.completed, true);
    assert.equal(a.actualTime, 30);
    assert.equal(app.getTaskById('g').completed, false);
    const u = app.applyBatchEdit(['a'], { done: 'undone' });
    assert.equal(u.changed, 1);
    assert.equal(app.getTaskById('a').completed, false);
});

test('批次修改：移出群組／加入群組沿用群組的迴圈間隔', () => {
    const app = makeApp(lib, [
        task('m', { groupId: 'grp_g', groupName: 'G', groupOrder: 1, recurring: { enabled: true, interval: 5, mode: 'fixed' } }),
        task('n', {}),
        task('o', { groupId: 'grp_g', groupName: 'G', groupOrder: 2, recurring: { enabled: true, interval: 5, mode: 'fixed' } })
    ]);
    const touched = [];
    app.updateGroupTaskDates = g => touched.push(g);
    app.applyBatchEdit(['n'], { group: 'grp_g' });
    const n = app.getTaskById('n');
    assert.equal(n.groupId, 'grp_g');
    assert.equal(n.recurring.interval, 5);
    assert.equal(n.groupOrder, 3);
    app.applyBatchEdit(['o'], { group: '__none' });
    assert.equal(app.getTaskById('o').groupId, null);
    assert.ok(touched.includes('grp_g'));
});

test('10 分鐘任務：湊滿 4 個才跳小獎勵（v8.2.5；必填產出、列出四個任務），不推進大獎勵；重勾不重複算', () => {
    const app = makeApp(lib, ['a', 'b', 'c', 'd', 'e'].map(id => task(id, { estimatedTime: '10min' })));
    app.modals = [];
    app.openRewardModal = o => app.modals.push(o);
    app.renderRewardBar = () => {};
    assert.equal(lib.MINI_PER_REWARD, 4);
    assert.equal(lib.countsAsMini(app.getTaskById('a')), true);
    for (const id of ['a', 'b', 'c']) { app.getTaskById(id).completed = true; app.grantBlockReward(id); }
    assert.equal(app.modals.length, 0);
    assert.equal(app.rewardState().mini.length, 3);
    assert.match(app.notifications.pop(), /3\/4，再 1 個/);
    app.getTaskById('a').completed = false; app.getTaskById('a').completed = true;
    assert.equal(app.grantBlockReward('a'), null);
    app.getTaskById('d').completed = true; app.grantBlockReward('d');
    assert.equal(app.modals.length, 1);
    assert.equal(app.modals[0].minutes, 5);
    assert.equal(app.modals[0].needOutput, true);
    assert.deepEqual(plain(app.modals[0].mini.map(m => m.title)), ['a', 'b', 'c', 'd']);
    const st = app.rewardState();
    assert.equal(st.progress, 0);
    assert.equal(st.dayCount, 0);
    assert.equal(st.mini.length, 0);
});

// v8.2.1：獎勵進度各裝置分開記錄，同步後加總，不會互相覆蓋
function devApp(deviceId, tasks) {
    const app = makeApp(lib, tasks);
    app.deviceId = deviceId;
    app.modals = [];
    app.openRewardModal = o => app.modals.push(o);
    app.renderRewardBar = () => {};
    return app;
}
const syncPair = (a, b) => {
    const m = lib.mergeCatalog(a.catalog, b.catalog, Date.now());
    a.catalog = lib.normalizeCatalog(plain(m));
    b.catalog = lib.normalizeCatalog(plain(m));
};

test('兩台裝置：A 完成 block、B 還沒同步就完成 10 分鐘任務 → 合併後大獎勵進度仍在', () => {
    const A = devApp('A', [task('blk')]);
    const B = devApp('B', [task('m1', { estimatedTime: '10min' })]);
    A.getTaskById('blk').completed = true; A.grantBlockReward('blk');
    B.getTaskById('m1').completed = true; B.grantBlockReward('m1');   // B 寫入時間比較新
    syncPair(A, B);
    assert.equal(A.rewardState().progress, 1);
    assert.equal(B.rewardState().progress, 1);
    assert.equal(B.rewardState().mini.length, 1);
    assert.equal(B.rewardState().dayCount, 1);
});

test('兩台裝置各完成 block、存入與用掉存摺 → 合併後加總', () => {
    const A = devApp('A', [task('a1'), task('a2')]);
    const B = devApp('B', [task('b1')]);
    for (const id of ['a1', 'a2']) { A.getTaskById(id).completed = true; A.grantBlockReward(id); }
    B.getTaskById('b1').completed = true; B.grantBlockReward('b1');
    A._rewardCtx = { mode: 'earn', minutes: 5, needOutput: false }; A.startNextBlock = () => {}; A._rewardSave();
    syncPair(A, B);
    assert.equal(A.rewardState().progress, 3);
    assert.deepEqual(plain(B.rewardState().bank), [5]);
    const dev = B._rewardDev(); dev.out5++; B._saveRewardDev(dev);   // 等同在 B 用掉存摺
    syncPair(A, B);
    assert.deepEqual(plain(A.rewardState().bank), []);
});

test('舊版整包進度當作起點：升級後接著累加', () => {
    const app = devApp('A', [task('x')]);
    app.catalog.reward = { state: { progress: 1, bank: [5], mini: [{ id: 'old', title: '舊' }], at: 5 } };
    app.getTaskById('x').completed = true; app.grantBlockReward('x');
    const st = app.rewardState();
    assert.equal(st.progress, 2);
    assert.deepEqual(plain(st.bank), [5]);
    assert.equal(st.mini.length, 1);
});
