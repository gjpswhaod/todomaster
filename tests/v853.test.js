// v8.5.3：按完成後沒在用時視窗按確認就離開，任務不能停在「已完成」（沒有用時、沒有迴圈下一次）
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const mk = (over = {}) => ({ id: 'r', title: '讀書', date: lib.localDateStr(), time: null, estimatedTime: '30min', blocks: 1, completedBlocks: 0,
    category: 'career', tags: [], completed: false, recurring: { enabled: true, interval: 1, mode: 'fixed', completedCount: 0 }, ...over });

function setup(over) {
    const app = makeApp(lib, [mk(over)]);
    let saves = 0;
    const save = app.saveToStorage;
    app.saveToStorage = function () { saves++; return save.apply(this, arguments); };
    app.grantBlockReward = () => {};
    return { app, saves: () => saves };
}

test('按完成只跳出用時視窗：任務資料不變、不存檔', () => {
    const { app, saves } = setup();
    assert.equal(app.beginCompleteTask('r'), 'asked');
    const t = app.getTaskById('r');
    assert.equal(t.completed, false);
    assert.equal(t.completedAt, undefined);
    assert.equal(app.tasks.length, 1);
    assert.equal(saves(), 0);
    assert.equal(app.pendingCompleteTask.taskId, 'r');
});

test('沒按確認就取消（或關掉視窗、離開 App）：任務維持未完成，可以重新完成', () => {
    const { app } = setup();
    app.beginCompleteTask('r');
    app.cancelCompleteTime();
    assert.equal(app.getTaskById('r').completed, false);
    assert.equal(app.pendingCompleteTask, null);
    assert.equal(app.tasks.length, 1);
});

test('按確認：記下實際用時、完成剩下的 blocks、建立迴圈的下一次', () => {
    const { app } = setup({ blocks: 2, completedBlocks: 1, estimatedTime: '30plus' });
    app.beginCompleteTask('r');
    app.completeTaskWithTime('r', 42, '');
    const t = app.getTaskById('r');
    assert.equal(t.completed, true);
    assert.equal(t.actualTime, 42);
    assert.equal(t.completedBlocks, 2);
    assert.ok(t.completedDate);
    assert.equal(app.tasks.filter(x => !x.completed).length, 1, '應該建立了下一次');
});

test('非連續任務：不跳視窗，直接完成並建立下一次', () => {
    const { app } = setup({ estimatedTime: 'non-continuous' });
    assert.equal(app.beginCompleteTask('r'), 'done');
    assert.equal(app.getTaskById('r').completed, true);
    assert.equal(app.tasks.filter(x => !x.completed).length, 1);
});
