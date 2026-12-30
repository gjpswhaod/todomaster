// v8.4.2：日曆活動側邊顏色＝日曆顏色；重新安排只能排到未來
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp, drop } = require('./load-app');

const lib = loadApp();
const t = (id, date, time, est = '30min') => ({ id, title: id, date, time, estimatedTime: est, blocks: 2, category: 'career', tags: [], completed: false });
const cfg = { category: 'life' };
const ev = (id, extra = {}) => ({ id, status: 'confirmed', summary: id, updated: '2026-12-01T00:00:00.000Z',
    start: { dateTime: '2026-12-20T09:00:00+08:00' }, end: { dateTime: '2026-12-20T09:30:00+08:00' }, ...extra });

test('日曆活動顏色：活動自訂色優先，否則日曆色（舊版色票換成目前畫面色）', () => {
    const app = makeApp(lib, []);
    app.gcalApply('primary', [ev('a', { colorId: '11' }), ev('b')], '2026-12-01', '2026-12-31', cfg, '#9fe1e7');
    const color = id => app.tasks.find(x => x.gcal.eventId === id).gcal.color;
    assert.equal(color('a'), '#d50000');
    assert.equal(color('b'), '#039be5');
});

test('日曆顏色改了（活動 updated 沒變）也會更新；自訂色碼直接用', () => {
    const app = makeApp(lib, []);
    app.gcalApply('primary', [ev('b')], '2026-12-01', '2026-12-31', cfg, '#9fe1e7');
    const r = app.gcalApply('primary', [ev('b')], '2026-12-01', '2026-12-31', cfg, '#123ABC');
    assert.equal(r.updated, 1);
    assert.equal(app.tasks[0].gcal.color, '#123abc');
    assert.equal(app.gcalApply('primary', [ev('b')], '2026-12-01', '2026-12-31', cfg, '#123ABC').updated, 0);
});

test('拖到今天已過去的時刻 → 預定時刻＝現在', () => {
    const today = lib.localDateStr(new Date());
    const app = makeApp(lib, [t('x', today, '23:59')]);
    app._nowSlot = () => ({ today, nowMin: 15 * 60 + 10 });   // 固定時鐘：現在若落在睡眠或用餐時段會順延
    const r = drop(app, app.tasks[0], today, '23:59', { prevId: null, fallback: '00:00' });
    assert.equal(r.clamped, true);
    assert.equal(r.newTime, '15:10');
    assert.equal(app.tasks[0].time, r.newTime);
});

test('在過去的日期重排 → 改到今天、現在', () => {
    const today = lib.localDateStr(new Date());
    const app = makeApp(lib, [t('x', '2020-01-01', '09:00')]);
    const r = drop(app, app.tasks[0], '2020-01-01', '09:00', { prevId: null, fallback: '12:00' });
    assert.equal(r.clamped, true);
    assert.equal(app.tasks[0].date, today);
});

test('排到未來不受影響', () => {
    const app = makeApp(lib, [t('x', '2099-01-01', '09:00')]);
    const r = drop(app, app.tasks[0], '2099-01-01', '09:00', { prevId: null, fallback: '15:00' });   // v8.9.0：12:00 是午餐，改用 15:00
    assert.equal(r.clamped, false);
    assert.equal(r.newTime, '15:00');
});

test('日曆視圖拖到過去的日期 → 今天、現在', () => {
    const today = lib.localDateStr(new Date());
    const app = makeApp(lib, [t('x', '2099-01-01', '09:00')]);
    app._nowSlot = () => ({ today, nowMin: 15 * 60 + 10 });
    const plan = app._viewDatePlan(app.tasks[0], '2020-01-01');
    assert.deepEqual([plan.date, plan.time, plan.clamped], [today, '15:10', true]);
    app._applyDrag('x', plan);
    assert.deepEqual([app.tasks[0].date, app.tasks[0].time], [today, '15:10']);
});
