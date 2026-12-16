// v8.8.9 拖到日曆活動（或課表）後面：新時刻從活動的結束時刻起算
'use strict';
process.env.TZ = 'Asia/Taipei';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const D = '2099-12-01';
const t = (id, time, est = '30min') => ({ id, title: id, date: D, time, estimatedTime: est, blocks: 2, category: 'career', tags: [], completed: false });
const ev = (id, time, end, est = '30plus', blocks = 2) => ({ ...t(id, time, est), blocks, gcal: { calendarId: 'primary', eventId: id, end } });
const times = app => Object.fromEntries(app.tasks.map(x => [x.id, x.time]));

test('gcalEventEnd：同日活動記結束時刻，全天／跨日不記', () => {
    const e = (s, en) => ({ start: { dateTime: s }, end: { dateTime: en } });
    assert.equal(lib.gcalEventEnd(e('2099-12-01T09:00:00+08:00', '2099-12-01T09:50:00+08:00')), '09:50');
    assert.equal(lib.gcalEventEnd(e('2099-12-01T23:00:00+08:00', '2099-12-02T01:00:00+08:00')), '');
    assert.equal(lib.gcalEventEnd({ start: { date: '2099-12-01' }, end: { date: '2099-12-02' } }), '');
});

test('日曆活動的預計時間＝實際分鐘（50 分鐘不會算成 60 分鐘）', () => {
    assert.equal(lib.getTaskPlannedMinutes(ev('g', '09:00', '09:50')), 50);
    assert.equal(lib.getTaskPlannedMinutes(ev('g', '09:00', '09:20', '30min')), 20);
    assert.equal(lib.getTaskPlannedMinutes(ev('g', '09:00', undefined)), 60);   // 舊資料沒有 end：照舊用 block 數
});

test('拖到日曆活動後面：從活動結束時刻開始', () => {
    const app = makeApp(lib, [ev('g', '09:00', '09:50'), t('x', '15:00')]);
    const x = app.tasks[1];
    assert.equal(app.dropReschedule(x, D, '15:00', { prevId: 'g' }).newTime, '09:50');
    const app2 = makeApp(lib, [ev('g', '09:00', '09:20', '30min'), t('x', '15:00')]);
    assert.equal(app2.dropReschedule(app2.tasks[1], D, '15:00', { prevId: 'g' }).newTime, '09:20');
});

test('落點在活動時間內（前一項結束時活動還沒結束）→ 改從活動結束時刻開始；連續的活動接著跳過', () => {
    const app = makeApp(lib, [t('a', '08:30'), ev('g', '08:45', '09:40'), ev('h', '09:40', '10:10', '30min'), t('x', '15:00')]);
    const x = app.tasks[3];
    app.dropReschedule(x, D, '15:00', { prevId: 'a' });
    assert.deepEqual(times(app), { a: '08:30', g: '08:45', h: '09:40', x: '10:10' });
});

test('gcalApply 把結束時刻存進 task.gcal.end', () => {
    const app = makeApp(lib, []);
    app.gcalApply('primary', [{ id: 'e1', status: 'confirmed', summary: 'e1', updated: '1',
        start: { dateTime: '2099-12-01T09:00:00+08:00' }, end: { dateTime: '2099-12-01T09:50:00+08:00' } }], '2099-11-01', '2099-12-31', { category: 'life' });
    assert.equal(app.tasks[0].gcal.end, '09:50');
    assert.equal(lib.getTaskPlannedMinutes(app.tasks[0]), 50);
});
