// v8.10.1 逾期／超前＝預定時刻前後 6 小時、逾期改排今天或明天、週視圖時段範圍與拖曳落點、複製回傳副本、壓縮保留時刻
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const D = '2099-01-05', NEXT = '2099-01-06';
const T = (id, time, extra = {}) => ({ id, title: id, description: '', date: D, time, estimatedTime: '30min', blocks: null, category: 'career', tags: [], recurring: null, completed: false, ...extra });
const B = n => ({ estimatedTime: '30plus', blocks: n });
const COURSE = { course: { name: 'x', end: '09:50' } };
const plain = x => JSON.parse(JSON.stringify(x));
const at = (h, m = 0, day = 5) => new Date(2099, 0, day, h, m);
const done = (h, m = 0, day = 5) => ({ completed: true, completedDate: lib.localDateStr(at(h, m, day)), completedAt: at(h, m, day).toISOString() });

test('逾期：超過預定時刻 6 小時才算；跨日照算；沒時刻與固定行程看日期', () => {
    assert.equal(lib.isTaskOverdue(T('a', '09:00'), at(14, 59)), false);
    assert.equal(lib.isTaskOverdue(T('a', '09:00'), at(15)), true);
    assert.equal(lib.isTaskOverdue(T('a', '22:00'), at(3, 59, 6)), false);
    assert.equal(lib.isTaskOverdue(T('a', '22:00'), at(4, 0, 6)), true);
    assert.equal(lib.isTaskOverdue(T('long', '08:00', B(16)), at(15)), false);   // 8 小時的任務：還沒到預定結束
    assert.equal(lib.isTaskOverdue(T('n', null), at(23, 59)), false);
    assert.equal(lib.isTaskOverdue(T('n', null), at(0, 0, 6)), true);
    assert.equal(lib.isTaskOverdue(T('c', '09:00', COURSE), at(20)), false);
    assert.equal(lib.isTaskOverdue(T('x', '09:00', done(10)), at(20)), false);
    assert.equal(lib.isTaskOverdue(T('u', null, { date: '9999-12-31' }), at(20)), false);
    assert.equal(lib.isTaskOverdue(T('s', null, { date: '' }), at(20)), false);
});

test('計畫安排：前後 6 小時內＝準時、更早＝超前、更晚＝補做', () => {
    const kind = (time, d, log) => lib.planStatusOf(T('a', time, d), log).kind;
    assert.equal(kind('16:00', done(10, 1)), 'ontime');
    assert.equal(kind('16:00', done(9, 59)), 'ahead');
    assert.equal(kind('09:00', done(14, 59)), 'ontime');
    assert.equal(kind('09:00', done(15)), 'late');
    assert.equal(kind('22:00', done(1, 0, 6)), 'ontime');           // 隔天凌晨 1 點做完昨晚 22:00 的
    assert.equal(kind('02:00', done(22, 0, 4)), 'ontime');
    assert.equal(lib.planStatusOf(T('a', '16:00', done(9))).label, '🚀 超前部署 7 小時');
    assert.equal(kind(null, done(23)), 'ontime');
    // 同一天內逾期重排：以原本時刻為準
    assert.equal(kind('16:00', done(16, 30), [{ taskId: 'a', date: D, time: '08:00', minutes: 0 }]), 'late');
});

test('逾期重排：今天有空檔排今天（不疊在一起），排不下排明天；沒時刻的不指定時刻', () => {
    const od = [T('a', '08:00'), T('b', '08:30')];
    const r = plain(lib.planOverdueReschedule([...od, T('other', '15:00')], od, D, 15 * 60));
    assert.deepEqual(r.map(x => [x.task.id, x.date, x.time]), [['a', D, '15:30'], ['b', D, '16:00']]);
    // 今天 15:00–23:00 塞滿（預設晚餐、盥洗以外）→ 明天，取離原時刻最近
    const full = [T('f1', '15:00', B(6)), T('f2', '18:30', B(7))];
    assert.deepEqual(plain(lib.planOverdueReschedule([...od, ...full], od, D, 15 * 60)).map(x => [x.task.id, x.date, x.time]),
        [['a', NEXT, '08:00'], ['b', NEXT, '08:30']]);
    const n = T('n', null, { date: '2099-01-04' });
    assert.deepEqual(plain(lib.planOverdueReschedule([n], [n], D, 600)).map(x => [x.date, x.time]), [[D, null]]);
    assert.deepEqual(plain(lib.planOverdueReschedule([n], [n], D, 23 * 60)).map(x => [x.date, x.time]), [[NEXT, null]]);
    // 昨天晚上 20:00 的，早上重排 → 今天 20:00
    const y = T('y', '20:00', { date: '2099-01-04' });
    assert.equal(lib.planOverdueReschedule([y], [y], D, 9 * 60)[0].time, '20:00');
});

test('同一天內重排記 0 分損失，改到別天照記', () => {
    const app = makeApp(lib, [T('a', '08:00')]);
    app.recordOverdueLoss(app.tasks[0], D);
    app.recordOverdueLoss(app.tasks[0], NEXT);
    assert.deepEqual(plain(app.overdueLossLog).map(r => [r.date, r.time, r.minutes]), [[D, '08:00', 0], [D, '08:00', 30]]);
});

test('週視圖範圍：平常 6–23；豁免任務在 5 點 → 5–23；在 23:30 → 6–24', () => {
    const r = s => plain(lib.weekHourRange(s));
    assert.deepEqual(r([]), { lo: 6, hi: 23 });
    assert.deepEqual(r([{ start: 600, end: 630 }]), { lo: 6, hi: 23 });
    assert.deepEqual(r([{ start: 315, end: 345 }]), { lo: 5, hi: 23 });
    assert.deepEqual(r([{ start: 23 * 60 + 30, end: 24 * 60 }]), { lo: 6, hi: 24 });
});

test('豁免任務可以排在睡眠時段，其他任務不行', () => {
    const tasks = [T('e', '23:15', { sleepExempt: true }), T('a', '10:00')];
    assert.equal(lib.scheduleError(tasks, D, '05:00', 30, 'e'), '');
    assert.notEqual(lib.scheduleError(tasks, D, '05:00', 30, 'a'), '');
    assert.notEqual(lib.scheduleError(tasks, D, '05:00', 30), '');
});

test('週視圖拖曳落點：對齊 15 分鐘或相鄰時段、避開上課時間、過去 → 現在；不動其他任務', () => {
    const app = makeApp(lib, [T('a', '16:00'), T('b', '14:00', B(2)), T('class', '09:00', COURSE)]);
    app._nowSlot = () => ({ today: D, nowMin: 8 * 60 });
    const plan = (date, m) => plain(app._weekDropPlan(app.tasks[0], date, m));
    assert.deepEqual(plan(NEXT, 10 * 60 + 5), { date: NEXT, time: '10:00', clamped: false, bumped: false });
    assert.equal(plan(D, 9 * 60 + 53).time, '09:50');              // 貼齊下課
    assert.equal(plan(D, 14 * 60 + 30).time, '14:30');             // 和其他任務重疊照放
    const hit = plan(D, 9 * 60 + 15);
    assert.ok(hit.bumped && hit.time === '09:50' || hit.time === '08:30');
    const past = plan('2099-01-04', 600);
    assert.ok(past.clamped && past.date === D && past.time === '08:00');
    app._weekDrop('a', { date: D, time: '14:30' });
    assert.deepEqual(app.tasks.map(t => t.time), ['14:30', '14:00', '09:00']);
});

test('複製：回傳副本 id；課表副本是一般任務；不帶原本的完成紀錄', () => {
    const app = makeApp(lib, [T('class', '09:00', { ...COURSE, ...done(10), actualTime: 50 })]);
    const copy = app.getTaskById(app.duplicateTask('class'));
    assert.equal(lib.isFixedTask(copy), false);
    assert.deepEqual([copy.completed, copy.completedDate, copy.actualTime, copy.date, copy.time], [false, null, null, D, '09:00']);
});

test('自動壓縮保留時刻與完成時間 → 視圖上照實際時段變暗顯示（v8.11.0）', () => {
    const today = lib.localDateStr(), day = lib.addDaysToDate(today, -8);
    const app = makeApp(lib, [T('old', '10:00', { date: day, ...B(3), completed: true, completedDate: day, completedAt: new Date(`${day}T15:00:00`).toISOString() })]);
    assert.equal(app.autoCompress(), 1);
    const { timed } = app._dayBlocks(day, []);
    assert.deepEqual(plain(timed.map(s => [s.t.id, s.start, s.end])), [['old', 810, 900]]);
    assert.equal(app._tasksOnDate(day).length, 1);
});
