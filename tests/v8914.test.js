// v8.9.14 非連續任務避開固定活動、迴圈任務「還要補 n 次」
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const D = '2099-01-05';
const base = { title: 't', description: '', date: D, estimatedTime: '30min', blocks: null, category: 'career', tags: [], recurring: null, completed: false };
const T = (id, time, extra = {}) => ({ ...base, id, title: id, time, ...extra });
const NC = (id, time, extra = {}) => T(id, time, { estimatedTime: 'non-continuous', ...extra });
const course = T('course', '14:00', { course: { name: '解剖', end: '16:00' }, estimatedTime: '30plus', blocks: 4 });
const moves = r => JSON.parse(JSON.stringify(r.moves.map(m => [m.task.id, m.from, m.to])));
const R = (date, rec, extra = {}) => ({ ...base, id: 'r', date, recurring: { enabled: true, interval: 1, mode: 'fixed', anchorDate: date, ...rec }, ...extra });

test('一鍵重排：非連續任務在課表、用餐時段裡 → 移到結束後；和一般任務同時刻不動', () => {
    const r = lib.planOverlapReflow([course, NC('a', '15:00'), NC('b', '12:10'), T('c', '09:00'), NC('d', '09:10'), NC('e', '16:00')], D);
    assert.deepEqual(moves(r), [['a', '15:00', '16:00'], ['b', '12:10', '12:40']]);
});

test('一鍵重排：今天不移到現在以前；已過去但沒重疊的非連續任務不算逾期', () => {
    const r = lib.planOverlapReflow([course, NC('a', '15:00'), NC('b', '09:00')], D, 17 * 60 + 2);
    assert.deepEqual(moves(r), [['a', '15:00', '17:05']]);
});

test('改日期、改時刻、新增時自動避開固定活動；只改名稱不動時刻', () => {
    const app = makeApp(lib, [{ ...course }, NC('a', '15:00', { date: '2099-01-06' }), NC('old', '15:00')]);
    app.updateTask('a', { date: D });
    assert.equal(app.getTaskById('a').time, '16:00');
    assert.match(app.notifications[0], /15:00 改到 16:00/);
    app.updateTask('old', { title: 'x' });
    assert.equal(app.getTaskById('old').time, '15:00');
    assert.equal(app.addTask(NC('n', '14:30')).time, '16:00');
    assert.equal(app.addTask(T('t30', '14:30')).time, '14:30');   // 一般任務維持原本規則
});

test('每天：前天、昨天沒做 → 還要補 2 次，實際完成 2 次後建立今天這一次', () => {
    assert.equal(lib.makeupCount(R('2026-12-21'), '2026-12-23'), 2);
    assert.equal(lib.makeupCount(R('2026-12-23'), '2026-12-23'), 0);
    const app = makeApp(lib, [R('2026-12-21', {}, { date: '2026-12-23' })]);   // 重新安排到今天，基準日不變
    let cur = app.tasks[0];
    for (let i = 0; i < 2; i++) {
        app.updateTask(cur.id, { completed: true });
        app.createNextRecurringTask(cur);
        cur = app.tasks[app.tasks.length - 1];
    }
    assert.equal(cur.date, '2026-12-23');
    assert.equal(lib.makeupCount(cur, '2026-12-23'), 0);
});

test('每週一：延後到週三 → 還要補 1 次（拖曳或在表單改日期都一樣），下一次是下週一', () => {
    for (const weekdays of [null, [1]]) {
        const t = R('2026-12-21', { interval: 7, weekdays }, { date: '2026-12-23' });
        assert.equal(lib.makeupCount(t, '2026-12-23'), 1);
    }
    const t = R('2026-12-21', { interval: 7, weekdays: [1] });
    const anchorDate = lib.rebaseAnchor(t, '2026-12-23', t.recurring);
    assert.equal(anchorDate, '2026-12-21');
    assert.equal(lib.nextRecurDate(anchorDate, t.recurring), '2026-12-28');
});

test('基準日：改到勾選的星期或改週期 → 新日期；沒改日期 → 不變', () => {
    const t = R('2026-12-21', {}, { date: '2026-12-23' });
    assert.equal(lib.rebaseAnchor(t, '2026-12-23', t.recurring), '2026-12-21');
    assert.equal(lib.rebaseAnchor(t, '2026-12-24', t.recurring, '2026-12-21'), '2026-12-24');
    assert.equal(lib.rebaseAnchor(t, '2026-12-23', { ...t.recurring, interval: 3 }), '2026-12-23');
    assert.equal(lib.rebaseAnchor(null, '2026-12-23', { interval: 1 }), '2026-12-23');
});

test('不顯示：依完成日順延、已暫停、已完成；重複次數、結束日期用完就停', () => {
    const today = '2026-12-23';
    assert.equal(lib.makeupCount(R('2026-12-20', { mode: 'auto' }), today), 0);
    assert.equal(lib.makeupCount(R('2026-12-20', {}, { paused: { date: '' } }), today), 0);
    assert.equal(lib.makeupCount(R('2026-12-20', {}, { completed: true }), today), 0);
    assert.equal(lib.makeupCount(R('2026-12-01', { repeatCount: 5, completedCount: 2 }), today), 3);
    assert.equal(lib.makeupCount(R('2026-12-20', { untilDate: '2026-12-21' }), today), 2);
});

test('群組：從最後一項往後推，只顯示在輪到的那一項', () => {
    const day = n => lib.addDaysToDate(lib.localDateStr(), n);
    const g = (id, n, o) => R(day(n), {}, { id, groupId: 'G', groupOrder: o });
    const app = makeApp(lib, [g('a', -4, 1), g('b', -3, 2)]);
    assert.deepEqual(app.tasks.map(t => app.makeupCountOf(t)), [3, 0]);
    app.tasks[1].date = day(0);
    assert.deepEqual(app.tasks.map(t => app.makeupCountOf(t)), [0, 0]);
});
