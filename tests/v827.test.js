// v8.2.7：「現在執行中」跨裝置同步、獎勵結束後開始時間最早的任務
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const today = lib.localDateStr();
const task = (id, extra = {}) => ({ id, title: id, date: today, time: null, estimatedTime: '30min', blocks: null, completedBlocks: 0, category: 'career', tags: [], completed: false, ...extra });
const plain = x => JSON.parse(JSON.stringify(x));
const quiet = app => { app.sleepStatus = () => ({ quiet: false, locked: false }); return app; };

test('獎勵結束後開始時間排序上最早的未完成任務（有時間優先，沒時間排後面）', () => {
    const app = quiet(makeApp(lib, [
        task('late', { time: '15:00' }), task('noTime'), task('early', { time: '09:00' }),
        task('done', { time: '08:00', completed: true }), task('reward', { time: '07:00', groupId: lib.REWARD_GROUP_ID }),
        task('tomorrow', { time: '06:00', date: '2999-01-01' })
    ]));
    assert.equal(app.startNextBlock('late').id, 'early');
    assert.equal(app.runningTaskId, 'early');
});

test('剛做的任務即使不是今天，也列入比較；最早的任務有子任務 → 開始第一個未完成子任務', () => {
    const app = quiet(makeApp(lib, [
        task('old', { time: '08:00', date: '2000-01-01', estimatedTime: '30plus', blocks: 3, completedBlocks: 1 }),
        task('p', { time: '07:00' }),
        task('s1', { parentId: 'p', completed: true }), task('s2', { parentId: 'p' })
    ]));
    assert.equal(app.earliestTask('old').id, 's2');
    app.getTaskById('s2').completed = true; app.getTaskById('p').completed = true;
    assert.equal(app.earliestTask('old').id, 'old');
});

test('現在執行中存在 catalog.run.cur，合併時較晚者為準、另一台套用後跟著變', () => {
    const A = makeApp(lib, [task('a'), task('b')]);
    const B = makeApp(lib, [task('a'), task('b')]);
    A._setRunning('a');
    assert.equal(plain(A.catalog.run.cur).taskId, 'a');
    B._setRunning('b');
    B.catalog.run.cur.at = A.catalog.run.cur.at + 10;
    const merged = lib.mergeCatalog(A.catalog, B.catalog, Date.now());
    A._applyState({ tasks: A.tasks, tags: [], overdueLossLog: [], deletedTasks: {}, catalog: merged });
    assert.equal(A.runningTaskId, 'b');
    assert.equal(lib.localStorage.getItem('todoRunningTask'), 'b');
    A._stopRunning();
    assert.equal(A.runningTaskId, null);
    assert.equal(plain(A.catalog.run.cur).taskId, null);
});

test('舊版只存在本機的現在執行中，開 App 時搬進 catalog', () => {
    const app = makeApp(lib, [task('a')]);
    app.runningTaskId = 'a';
    app._loadRunning(true);
    assert.equal(plain(app.catalog.run.cur).taskId, 'a');
});
