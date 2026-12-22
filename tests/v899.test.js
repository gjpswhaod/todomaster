// v8.9.9 一鍵重排重疊任務、子任務比 block 多時進度條一格一個子任務
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./load-app');

const lib = loadApp();
const D = '2099-01-05';
const base = { title: 't', description: '', date: D, estimatedTime: '30min', blocks: null, category: 'career', tags: [], recurring: null, completed: false };
const T = (id, time, extra = {}) => ({ ...base, id, title: id, time, ...extra });
const moves = r => JSON.parse(JSON.stringify(r.moves.map(m => [m.task.id, m.from, m.to])));

test('重疊的後一項移到原時刻後第一個空檔；不重疊的不動', () => {
    const r = lib.planOverlapReflow([T('a', '09:00'), T('b', '09:15'), T('c', '09:30'), T('d', '14:00')], D);
    // a 保留 9:00–9:30；b 重疊 → c 佔 9:30，b 放到 10:00
    assert.deepEqual(moves(r), [['b', '09:15', '10:00']]);
    assert.equal(r.unplaced.length, 0);
});

test('和用餐、課表重疊的任務移開；已完成、子任務、固定行程不算', () => {
    const tasks = [
        T('lunch', '12:10'),                                  // 午餐 12:00–12:40
        T('course', '14:00', { course: { name: '解剖', end: '16:00' }, estimatedTime: '30plus', blocks: 4 }),
        T('x', '15:00'),
        T('done', '09:00', { completed: true }), T('d2', '09:00'),
        T('sub', '09:00', { parentId: 'd2' })
    ];
    const r = lib.planOverlapReflow(tasks, D);
    assert.deepEqual(moves(r), [['lunch', '12:10', '12:40'], ['x', '15:00', '16:00']]);
});

test('今天：不排到現在之前；後面放不下改從現在找；到 23:00 放不下回報', () => {
    const big = { estimatedTime: '30plus', blocks: 8 };        // 240 分
    const r = lib.planOverlapReflow([T('a', '20:00'), T('b', '20:10', big)], D, 19 * 60 + 2);
    // b 原時刻後（20:30 起）到 23:00 只有 150 分 → 從現在 19:05 找，19:05–23:05 也超過 → 排不下
    assert.deepEqual(moves(r), []);
    assert.deepEqual([...r.unplaced.map(t => t.id)], ['b']);
    const r2 = lib.planOverlapReflow([T('a', '20:00'), T('b', '20:10'), T('c', '22:00', { estimatedTime: '30plus', blocks: 2 })], D, 19 * 60 + 2);
    assert.deepEqual(moves(r2), [['b', '20:10', '20:30'], ['c', '22:00', '21:00']]);   // c 撞到盥洗 22:00–23:00 → 從現在找
    const r3 = lib.planOverlapReflow([T('a', '20:30', { estimatedTime: '30plus', blocks: 3 }), T('b', '21:30')], D, 19 * 60 + 58);
    // b 原時刻之後到 23:00 沒空檔（a 到 22:00、盥洗 22:00–23:00）→ 從現在（對齊到 20:00）找
    assert.deepEqual(moves(r3), [['b', '21:30', '20:00']]);
});

test('執行中的任務保留原時刻，和它重疊的是另一項要移', () => {
    const r = lib.planOverlapReflow([T('a', '09:00'), T('run', '09:10')], D, -1, 'run');
    assert.deepEqual(moves(r), [['a', '09:00', '09:40']]);
});

test('進度條：子任務比 block 多 → 一格一個子任務；否則照 block', () => {
    const p = { id: 'p', estimatedTime: '30plus', blocks: 2, completedBlocks: 2, completed: false };
    const subs = n => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, completed: i < 2 }));
    assert.deepEqual({ ...lib.taskProgressSegments(p, subs(5)) }, { total: 5, done: 2, bySubtask: true });
    assert.deepEqual({ ...lib.taskProgressSegments(p, subs(2)) }, { total: 2, done: 2, bySubtask: false });
    assert.deepEqual({ ...lib.taskProgressSegments({ ...p, completed: true }, subs(5)) }, { total: 5, done: 5, bySubtask: true });
    assert.deepEqual({ ...lib.taskProgressSegments({ id: 'q', estimatedTime: '30min' }, subs(3)) }, { total: 3, done: 2, bySubtask: true });
    assert.equal(lib.taskProgressSegments({ id: 'q', estimatedTime: '30min' }, subs(1)), null);
});

test('時間衝突 → 當天最近可用時間：避開用餐、課表與其他任務；今天不早於現在', () => {
    const tasks = [T('x', '11:00'), T('course', '13:00', { course: { name: '生化', end: '15:00' } })];
    // 12:10 撞午餐 12:00–12:40 → 12:40 放 30 分會撞 13:00 的課 → 往前 11:30（x 11:00–11:30 之後）
    assert.equal(lib.nearestFreeTime(tasks, D, '12:10', 30, 'me'), '11:30');
    assert.equal(lib.nearestFreeTime(tasks, D, '12:10', 20, 'me'), '12:40');
    // 14:00、60 分撞課 → 前面 12:40–13:00 放不下，往後 15:00
    assert.equal(lib.nearestFreeTime(tasks, D, '14:00', 60, 'me'), '15:00');
    // 22:30 撞盥洗與睡眠 → 21:30
    assert.equal(lib.nearestFreeTime(tasks, D, '22:30', 30, 'me'), '21:30');
    // 今天現在 12:41 → 不能往前，12:45 放 30 分撞課 → 15:00
    assert.equal(lib.nearestFreeTime(tasks, D, '12:10', 30, 'me', 12 * 60 + 41), '15:00');
    // 自己不擋自己
    assert.equal(lib.nearestFreeTime(tasks, D, '11:10', 30, 'x'), '11:10');
    // 時間不夠 → null
    assert.equal(lib.nearestFreeTime([], D, '22:30', 30, null, 22 * 60 + 40), null);
});

test('v8.9.10 今天時段已過、沒完成的逾期任務也排到現在以後的空檔；執行中、還沒過完的不算', () => {
    const now = 13 * 60 + 2;
    const r = lib.planOverlapReflow([
        T('late', '09:00'),                    // 9:00–9:30 已過 → 逾期
        T('done', '10:00', { completed: true }),
        T('doing', '12:50'),                   // 12:50–13:20 還沒過完 → 不動
        T('run', '11:00'),                     // 執行中 → 不動
        T('next', '14:00')
    ], D, now, 'run');
    assert.deepEqual(moves(r), [['late', '09:00', '13:20']]);
    assert.equal(r.moves[0].overdue, true);
    // 未來的日子（nowMin = -1）沒有逾期
    assert.deepEqual(moves(lib.planOverlapReflow([T('a', '09:00')], D)), []);
});
