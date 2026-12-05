// v8.1.0 獎勵任務：block 觸發、大獎勵、存摺上限、日曆活動直接存、穿插搬遷、權重抽選
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const task = (id, extra = {}) => ({ id, title: id, date: lib.localDateStr(), time: null, estimatedTime: '30min', blocks: null, completedBlocks: 0, category: 'career', tags: [], completed: false, ...extra });
const plain = x => JSON.parse(JSON.stringify(x));

function rewardApp(tasks) {
    const app = makeApp(lib, tasks);
    app.modals = [];
    app.openRewardModal = opts => app.modals.push(opts);
    app.renderRewardBar = () => {};
    return app;
}

test('只有 30 分鐘／多 blocks 算 block；10 分鐘、非連續、獎勵任務本身不算', () => {
    assert.equal(lib.countsAsBlock(task('a')), true);
    assert.equal(lib.countsAsBlock(task('b', { estimatedTime: '30plus', blocks: 3 })), true);
    assert.equal(lib.countsAsBlock(task('c', { estimatedTime: '10min' })), false);
    assert.equal(lib.countsAsBlock(task('d', { estimatedTime: 'non-continuous' })), false);
    assert.equal(lib.countsAsBlock(task('e', { groupId: lib.REWARD_GROUP_ID })), false);
});

test('每完成一個 block 跳一次小獎勵，第 4 個換成 10 分鐘大獎勵；同一段取消再勾不重複給', () => {
    const app = rewardApp([task('a'), task('b'), task('c'), task('d')]);
    for (const id of ['a', 'b', 'c', 'd']) {
        app.getTaskById(id).completed = true;
        app.grantBlockReward(id);
    }
    assert.deepEqual(app.modals.map(m => m.minutes), [5, 5, 5, 10]);
    assert.equal(app.modals[3].big, true);
    assert.equal(app.rewardState().progress, 0);
    assert.equal(app.rewardState().dayCount, 4);
    app.getTaskById('a').completed = false;
    app.getTaskById('a').completed = true;
    assert.equal(app.grantBlockReward('a'), null);
    assert.equal(app.modals.length, 4);
});

test('多 block 任務：每點掉一段給一次；最後整個勾完不會補發已領過的段', () => {
    const app = rewardApp([task('m', { estimatedTime: '30plus', blocks: 3 })]);
    const m = app.getTaskById('m');
    m.completedBlocks = 1; app.grantBlockReward('m');
    m.completedBlocks = 2; app.grantBlockReward('m');
    m.completedBlocks = 1; m.completedBlocks = 2; app.grantBlockReward('m');   // 取消第 2 段再點回來
    assert.equal(app.modals.length, 2);
    m.completedBlocks = 3; m.completed = true; app.grantBlockReward('m');
    assert.equal(app.modals.length, 3);
});

test('日曆活動完成：獎勵直接存進存摺不跳窗；存摺滿了就作廢', () => {
    const tasks = [];
    for (let i = 0; i < 6; i++) tasks.push(task('g' + i, { gcal: { calendarId: 'c', eventId: 'e' + i } }));
    const app = rewardApp(tasks);
    tasks.forEach(t => { t.completed = true; app.grantBlockReward(t.id); });
    assert.equal(app.modals.length, 0);
    const st = app.rewardState();
    // 5+5+5+10 = 25 > 20：第 4 個（大獎勵 10）放不下 → 作廢；第 5 個 5 分鐘放得下 → 20；第 6 個作廢
    assert.deepEqual(plain(st.bank), [5, 5, 5, 5]);
    assert.equal(lib.rewardBankTotal(st), lib.REWARD_BANK_MAX);
    assert.ok(app.notifications.some(n => n.includes('作廢')));
});

test('穿插群組的未完成任務搬進獎勵群組（保留備註、取消迴圈與日期），並關掉穿插', () => {
    const app = rewardApp([
        task('r1', { groupId: 'g', groupName: '休息', groupOrder: 2, description: '伸展', recurring: { enabled: true, interval: 1 }, estimatedTime: '10min' }),
        task('r2', { groupId: 'g', groupName: '休息', groupOrder: 1, description: '散步', recurring: { enabled: true, interval: 1 }, estimatedTime: '10min' }),
        task('done', { groupId: 'g', completed: true }),
        task('other', { groupId: 'h' })
    ]);
    app.catalog.groups.g = { name: '休息', interleave: true, at: 1 };
    app.ensureRewardGroup();
    assert.equal(app.migrateInterleaveToReward(), 2);
    const r1 = app.getTaskById('r1'), r2 = app.getTaskById('r2');
    assert.equal(r1.groupId, lib.REWARD_GROUP_ID);
    assert.equal(r1.description, '伸展');
    assert.equal(r1.recurring, null);
    assert.equal(r1.date, '9999-12-31');
    assert.ok(r2.groupOrder < r1.groupOrder);   // 保留原本順序
    assert.equal(app.getTaskById('done').groupId, 'g');
    assert.equal(app.getTaskById('other').groupId, 'h');
    assert.equal(app.catalog.groups.g.interleave, false);
    assert.equal(app.migrateInterleaveToReward(), 0);   // 第二次不再搬
});

test('權重抽選：權重高的比較常抽到；獎勵任務不出現在首頁', () => {
    const items = [{ id: 'a', w: 1 }, { id: 'b', w: 3 }];
    let seq = [0.1, 0.3, 0.6, 0.9];
    const picks = seq.map(r => lib.pickWeighted(items, x => x.w, () => r).id);
    assert.deepEqual(picks, ['a', 'b', 'b', 'b']);
    assert.equal(lib.pickWeighted([], () => 1), null);
    assert.equal(lib.rewardWeight({ rewardWeight: 99 }), 10);
    assert.equal(lib.rewardWeight({}), 1);

    const app = rewardApp([task('x'), task('rw', { groupId: lib.REWARD_GROUP_ID, date: '9999-12-31' })]);
    app.currentFilter = 'all'; app.searchQuery = ''; app.showCompleted = true; app.sortMode = 'drag';
    assert.deepEqual(app.getFilteredTasks().map(t => t.id), ['x']);
    app.currentFilter = 'group:' + lib.REWARD_GROUP_ID;
    assert.deepEqual(app.getFilteredTasks().map(t => t.id), ['rw']);
});

test('獎勵進度跨裝置同步：存在 catalog.reward，合併取較新的', () => {
    const a = { reward: { state: { progress: 1, bank: [5], at: 10 } } };
    const b = { reward: { state: { progress: 3, bank: [5, 10], at: 20 } } };
    const m = lib.mergeCatalog(a, b, 30);
    assert.equal(m.reward.state.progress, 3);
    assert.deepEqual(plain(lib.normalizeRewardState({ bank: [5, 7, 10], progress: 9 })), { progress: 3, bank: [5, 10], day: '', dayCount: 0, total: 0, mini: [] });
});
