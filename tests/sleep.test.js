// v8.2.3 睡眠鎖定與睡前彙整：睡眠時段、排程檢查、彙整（含 10 分鐘合併、解鎖理由）、各裝置分開記錄、緩衝、緊急解鎖、逾期清單；v8.2.5 緩衝停止、進行中任務可完成；v8.2.6 完成這個 block／整個任務
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const plain = x => JSON.parse(JSON.stringify(x));
const localStorage = lib.localStorage;
const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime();   // 2026-12-d h:m（本地時間）
const task = (id, extra = {}) => ({ id, title: id, date: '2026-12-06', time: null, estimatedTime: '30min', blocks: null, completedBlocks: 0, category: 'career', tags: [], completed: false, ...extra });

function sleepApp(tasks = [], deviceId = 'A') {
    const app = makeApp(lib, tasks);
    app.deviceId = deviceId;
    app.checkSleepLock = () => {};
    return app;
}

test('睡眠時段＝23:00–06:00；00:00–05:59 算前一天的夜晚；週日開頭', () => {
    assert.equal(lib.isSleepMinute(22 * 60 + 59), false);
    assert.equal(lib.isSleepMinute(23 * 60), true);
    assert.equal(lib.isSleepMinute(5 * 60 + 59), true);
    assert.equal(lib.isSleepMinute(6 * 60), false);
    assert.equal(lib.sleepDayOf(at(7, 1)), '2026-12-06');
    assert.equal(lib.sleepDayOf(at(6, 23, 30)), '2026-12-06');
    assert.equal(lib.sleepDayOf(at(7, 6)), '2026-12-07');
    assert.equal(lib.weekStartOf('2026-12-06'), '2026-12-06');   // 週日（v8.20.0 起週日開頭）
    assert.equal(lib.weekStartOf('2026-12-12'), '2026-12-06');   // 週六 → 該週週日
});

test('排任務：開始在睡眠時段、或結束超過 23:00 都擋下', () => {
    assert.match(lib.scheduleError([], '', '23:00', 30), /睡眠時段/);
    assert.match(lib.scheduleError([], '', '05:59', 10), /睡眠時段/);
    assert.match(lib.scheduleError([], '', '22:45', 30), /超過 23:00/);
    assert.equal(lib.scheduleError([], '', '22:30', 30), '');
    assert.equal(lib.scheduleError([], '', '06:00', 30), '');
    assert.equal(lib.scheduleError([], '', null, 30), '');
});

test('block 產出記到彙整：多 block 標段數、子任務標主任務、10 分鐘×3 合併一格', () => {
    const app = sleepApp([task('p', { title: '讀病理', estimatedTime: '30plus', blocks: 2 }), task('s', { title: '第一章', parentId: 'p' }), task('m3', { title: 'C', estimatedTime: '10min' })]);
    app._saveOutputToTask(app.getTaskById('p'), '讀完 1–20 頁\n下一步：畫圖', '【Block 1/2】', '讀病理（Block 1/2）');
    app._saveOutputToTask(app.getTaskById('s'), '第一章筆記');
    app._saveOutputToTask(app.getTaskById('m3'), '三件小事', '【10分鐘×3：A、B、C】', 'A、B、C');
    const day = lib.sleepDayOf(Date.now());
    const sum = lib.buildSleepSummary(app.catalog.sleep, day);
    assert.deepEqual(plain(sum.rows.map(r => r.task)), ['讀病理（Block 1/2）', '讀病理／第一章', 'A、B、C']);
    assert.equal(sum.rows[0].text, '讀完 1–20 頁\n下一步：畫圖');
    // 任務本身的 nextStepNotes 照舊串接
    assert.match(app.getTaskById('p').nextStepNotes, /【第一章】第一章筆記/);
});

test('Markdown：| 跳脫、換行變 <br>，附上當晚的緊急解鎖理由', () => {
    const sleep = {
        d_A: { at: 1, outputs: [{ at: at(6, 10), day: '2026-12-06', task: 'A|B', text: '第一行\n第二行' }], unlocks: [{ at: at(7, 0, 10), until: at(7, 1, 10), day: '2026-12-06', reason: '明早交報告' }] }
    };
    const md = lib.sleepSummaryMarkdown(lib.buildSleepSummary(sleep, '2026-12-06'));
    assert.match(md, /^\| 任務 \| 過程思考 \| 產出和下一步 \|\n\| --- \| --- \| --- \|\n\| A\\\|B \|  \| • 第一行<br>• 第二行 \|/);
    assert.match(md, /緊急解鎖理由\*\*\n- 00:10–01:10：明早交報告/);
    // 過了 12 點才解鎖也算前一天；隔天的彙整不列
    assert.doesNotMatch(lib.sleepSummaryMarkdown(lib.buildSleepSummary(sleep, '2026-12-07')), /明早交報告/);
    assert.match(lib.sleepSummaryMarkdown(lib.buildSleepSummary({}, '2026-12-07')), /沒有 block 產出/);
});

test('兩台裝置各寫各的紀錄，合併後彙整與解鎖次數都加總，不互蓋', () => {
    const a = sleepApp([task('x')], 'A');
    const b = sleepApp([task('y')], 'B');
    a.logSleepOutput('x', 'A 的產出');
    b.logSleepOutput('y', 'B 的產出');
    const merged = lib.mergeCatalog(a.catalog, b.catalog, Date.now());
    const day = lib.sleepDayOf(Date.now());
    assert.deepEqual(plain(lib.buildSleepSummary(merged.sleep, day).rows.map(r => r.text).sort()), ['A 的產出', 'B 的產出']);
    const s = { d_A: { at: 1, unlocks: [{ at: at(1, 23, 30), day: '2026-12-01', reason: 'a' }] }, d_B: { at: 1, unlocks: [{ at: at(3, 23, 30), day: '2026-12-03', reason: 'b' }, { at: at(28, 23), day: '2026-11-28', reason: '上週' }] } };
    assert.equal(lib.sleepUnlocksInWeek(s, '2026-12-05').length, 2);   // 11/29–12/5 這週（週日～週六）：A 一次＋B 一次，11/28 那筆算上週
    assert.equal(lib.sleepUnlocksInWeek(s, '2026-12-06').length, 0);   // 週日晚上（12/6）就是新的一週，次數刷新
    assert.equal(lib.SLEEP_UNLOCK_PER_WEEK, 2);
});

test('鎖定狀態：23:30 鎖定；緊急解鎖 1 小時內不鎖；06:00 解除', () => {
    const app = sleepApp();
    assert.equal(app.sleepStatus(new Date(at(6, 22, 59))).quiet, false);
    assert.equal(app.sleepStatus(new Date(at(6, 23, 30))).locked, true);
    assert.equal(app.sleepStatus(new Date(at(7, 3))).locked, true);
    assert.equal(app.sleepStatus(new Date(at(7, 6))).quiet, false);
    app.catalog.sleep = { d_A: { at: 1, unlocks: [{ at: at(6, 23, 30), until: at(6, 23, 30) + lib.SLEEP_UNLOCK_MS, day: '2026-12-06', reason: 'r' }] } };
    const st = app.sleepStatus(new Date(at(7, 0, 10)));
    assert.equal(st.locked, false);
    assert.ok(st.unlock);
    assert.equal(app.sleepStatus(new Date(at(7, 0, 31))).locked, true);
});

test('緩衝：23:00 前開始的執行中任務可以做完那一段（最晚 23:25），做完就鎖', () => {
    const app = sleepApp([task('run'), task('other')]);
    localStorage.removeItem('todoSleepBuffer');
    app.runningTaskId = 'run';
    localStorage.setItem('todoRunningSince', String(at(6, 22, 40)));
    let st = app.sleepStatus(new Date(at(6, 23, 5)));
    assert.equal(st.locked, false);
    assert.equal(st.buffer.taskId, 'run');
    assert.equal(app.sleepStatus(new Date(at(6, 23, 26))).locked, true);   // 超過 23:25
    app.getTaskById('run').completed = true;
    assert.equal(app.sleepStatus(new Date(at(6, 23, 10))).locked, true);   // 那一段做完了
    // 23:00 之後才開始的不給緩衝（隔天晚上重新判定）
    app.getTaskById('other').completed = false;
    app.runningTaskId = 'other';
    localStorage.setItem('todoRunningSince', String(at(7, 23, 1)));
    assert.equal(app.sleepStatus(new Date(at(7, 23, 2))).locked, true);
    localStorage.removeItem('todoSleepBuffer');
    localStorage.removeItem('todoRunningSince');
});

test('sleepBlocks：鎖定時擋開始／完成；緩衝中只放行該任務與其子任務；解鎖時全放行', () => {
    const app = sleepApp([task('run'), task('sub', { parentId: 'run' }), task('other')]);
    app.sleepStatus = () => ({ quiet: true, locked: true, day: '2026-12-06' });
    assert.equal(app.sleepBlocks('other'), true);
    assert.match(app.notifications.pop(), /不能開始或完成任務/);
    app.sleepStatus = () => ({ quiet: true, locked: false, day: '2026-12-06', buffer: { taskId: 'run', title: 'run' } });
    assert.equal(app.sleepBlocks('run'), false);
    assert.equal(app.sleepBlocks('sub'), false);
    assert.equal(app.sleepBlocks('other'), true);
    assert.equal(app.sleepBlocks(), true);   // 緩衝中不能開始別的任務
    app.sleepStatus = () => ({ quiet: true, locked: false, day: '2026-12-06', unlock: { until: 0 } });
    assert.equal(app.sleepBlocks('other'), false);
    app.sleepStatus = () => ({ quiet: false, locked: false, day: '2026-12-06' });
    assert.equal(app.sleepBlocks('other'), false);
});

test('逾期處理清單：當天與更早沒完成、有排日期的任務；排除日曆活動、獎勵、子任務、已完成、明天的', () => {
    const app = sleepApp([
        task('today', { time: '20:00' }), task('old', { date: '2026-12-01' }), task('done', { completed: true }),
        task('tmr', { date: '2026-12-07' }), task('sub', { parentId: 'today' }), task('rw', { groupId: lib.REWARD_GROUP_ID, date: '9999-12-31' }),
        task('gc', { gcal: { id: 'e1' } }), task('staged', { date: '' }), task('nolimit', { date: '9999-12-31' })
    ]);
    assert.deepEqual(plain(app.sleepOverdueTasks('2026-12-06').map(t => t.id)), ['old', 'today']);
});

test('裝置紀錄只保留最近 21 天', () => {
    const dev = lib.normalizeSleepDev({ outputs: [{ at: 1, day: '2026-11-01', task: 'x', text: 'old' }, { at: 2, day: '2026-12-01', task: 'y', text: 'new' }] });
    assert.deepEqual(plain(lib.pruneSleepDev(dev, '2026-12-06').outputs.map(o => o.text)), ['new']);
});

// ===== v8.2.5 緩衝調整 =====
test('緩衝中按停止執行：緩衝立刻結束（進入鎖定、跳睡覺視窗），停止的任務記為可完成', () => {
    const app = sleepApp([task('run')]);
    let opened = 0;
    app.checkSleepLock = force => { if (force) opened++; };
    app.renderTasks = () => {};
    localStorage.removeItem('todoSleepBuffer');
    localStorage.removeItem('todoSleepFinish');
    app._now = () => at(6, 23, 5);
    const realStatus = app.sleepStatus.bind(app);
    app.sleepStatus = (now = new Date(at(6, 23, 5))) => realStatus(now);
    app.runningTaskId = 'run';
    localStorage.setItem('todoRunningTask', 'run');
    localStorage.setItem('todoRunningSince', String(at(6, 22, 40)));
    assert.equal(app.sleepStatus().buffer.taskId, 'run');
    app.toggleRunning('run');
    assert.equal(app.runningTaskId, null);
    assert.match(app.notifications.pop(), /緩衝結束/);
    assert.equal(opened, 1);
    const st = app.sleepStatus();
    assert.equal(st.locked, true);
    assert.equal(st.buffer, undefined);
    assert.equal(app._sleepFinishTask(st.day).id, 'run');
    localStorage.removeItem('todoSleepBuffer');
    localStorage.removeItem('todoSleepFinish');
});

test('睡眠時段：只放行進行中的任務（含子任務）標示完成；完成一段後就不再放行', () => {
    const app = sleepApp([task('run', { blocks: 3, estimatedTime: '30plus' }), task('sub', { parentId: 'run' }), task('other')]);
    localStorage.removeItem('todoSleepFinish');
    app._now = () => at(6, 23, 40);
    app._markSleepFinish('run');
    app.sleepStatus = () => ({ quiet: true, locked: true, day: '2026-12-06' });
    app._sleepPending = false;
    assert.equal(app.sleepBlocks('run'), false);
    assert.equal(app._sleepPending, true);   // 關掉完成視窗後補跳睡前彙整
    assert.equal(app.sleepBlocks('sub'), false);
    assert.equal(app.sleepBlocks('other'), true);
    assert.equal(app.sleepBlocks(), true);   // 仍不能開始任務
    app.getTaskById('run').completedBlocks = 1;   // 做完一段
    assert.equal(app._sleepFinishTask('2026-12-06'), null);
    assert.equal(app.sleepBlocks('run'), true);
    // 隔天的睡眠日不沿用
    app.getTaskById('run').completedBlocks = 0;
    assert.equal(app._sleepFinishTask('2026-12-07'), null);
    localStorage.removeItem('todoSleepFinish');
});

test('鎖定時正在執行的任務：停止執行並記為可完成', () => {
    const app = makeApp(lib, [task('run')]);
    app.deviceId = 'A';
    app.renderTasks = () => {}; app.updateUI = () => {}; app.renderSleepBanner = () => {}; app.openSleepModal = () => {};
    localStorage.removeItem('todoSleepFinish');
    app._now = () => at(6, 23, 40);
    app.sleepStatus = () => ({ quiet: true, locked: true, day: '2026-12-06' });
    app.runningTaskId = 'run';
    app.checkSleepLock();
    assert.equal(app.runningTaskId, null);
    assert.equal(app._sleepFinishTask('2026-12-06').id, 'run');
    assert.equal(app._sleepFinishId, 'run');
    localStorage.removeItem('todoSleepFinish');
});

test('v8.2.6 剩下幾段：子任務＝未完成子任務數、多 blocks＝剩下 block 數、其他 1', () => {
    const app = sleepApp([
        task('multi', { blocks: 4, estimatedTime: '30plus', completedBlocks: 1 }),
        task('par', { blocks: 3, estimatedTime: '30plus' }), task('s1', { parentId: 'par', completed: true }), task('s2', { parentId: 'par' }), task('s3', { parentId: 'par' }),
        task('one')
    ]);
    assert.equal(app._remainingSegments(app.getTaskById('multi')), 3);
    assert.equal(app._remainingSegments(app.getTaskById('par')), 2);
    assert.equal(app._remainingSegments(app.getTaskById('one')), 1);
});

test('v8.2.6 睡前收尾：「完成這個 block」完成下一段，「完成整個任務」剩下一併完成，兩者都詢問用時', () => {
    const app = sleepApp([task('multi', { blocks: 4, estimatedTime: '30plus', completedBlocks: 1 }), task('par', { blocks: 2, estimatedTime: '30plus' }), task('s1', { parentId: 'par' }), task('s2', { parentId: 'par' })]);
    app.sleepBlocks = () => false;
    const calls = [];
    app.openBlockTimeModal = (...a) => calls.push(['block', ...a]);
    app.openSubtaskTimeModal = (...a) => calls.push(['sub', ...a]);
    app.finishSleepTask('multi');
    app.finishSleepTask('multi', { all: true });
    app.finishSleepTask('par', { all: true });
    assert.deepEqual(plain(calls), [
        ['block', 'multi', 1, 2, { finishAll: false }],
        ['block', 'multi', 1, 2, { finishAll: true }],
        ['sub', 's1', { finishAll: true }]
    ]);
});

test('v8.2.6 完成整個任務（子任務）：其餘子任務與主任務標示完成，不再列入逾期清單', () => {
    const app = sleepApp([task('par', { blocks: 2, estimatedTime: '30plus', actualTime: 20 }), task('s1', { parentId: 'par', completed: true, actualTime: 20 }), task('s2', { parentId: 'par' })]);
    app._completeParentWithSubs(app.getTaskById('par'));
    assert.equal(app.getTaskById('s2').completed, true);
    const p = app.getTaskById('par');
    assert.equal(p.completed, true);
    assert.equal(p.completedBlocks, 2);
    assert.equal(app.sleepOverdueTasks('2026-12-06').some(t => t.id === 'par'), false);
});

test('v8.9.8 緊急解鎖週日晚上刷新：週日～週六算一週，週日凌晨仍算週六晚上', () => {
    const s = { d_A: { at: 1, unlocks: [{ at: 1, day: '2026-12-15', reason: '週二' }, { at: 2, day: '2026-12-19', reason: '週六' }] } };
    assert.equal(lib.sleepUnlocksInWeek(s, '2026-12-19').length, 2);   // 週六晚上：已用完
    assert.equal(lib.sleepUnlocksInWeek(s, '2026-12-20').length, 0);   // 週日晚上：刷新
    assert.equal(lib.sleepUnlocksInWeek(s, '2026-12-26').length, 0);
    // 週日 01:00 屬於週六晚上的睡眠日 → 還是上一週
    assert.equal(lib.sleepDayOf(new Date(2026, 11, 20, 1, 0).getTime()), '2026-12-19');
    assert.equal(lib.sleepDayOf(new Date(2026, 11, 20, 23, 30).getTime()), '2026-12-20');
});
