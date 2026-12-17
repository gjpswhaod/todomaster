// v8.0.2 拖曳重排時刻：時段開始時刻、任務相連不留碎片
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const D = '2099-12-01';   // v8.4.2 起不能排到過去，測試用未來日期
const t = (id, time, est = '30min') => ({ id, title: id, date: D, time, estimatedTime: est, blocks: 2, category: 'career', tags: [], completed: false });
const EARLY_MEALS = { breakfast: { start: '06:00', min: 5 }, lunch: { start: '06:10', min: 5 }, dinner: { start: '06:20', min: 5 } };
const times = app => Object.fromEntries(app.tasks.map(x => [x.id, x.time]));

test('拖到空的時段最前面＝該時段開始時刻', () => {
    const app = makeApp(lib, [t('x', '09:00')]);
    app.saveMealSettings(EARLY_MEALS);   // v8.9.0：用餐時段移到清晨，不影響這裡的拖曳規則
    const x = app.tasks[0];
    assert.equal(app.dropReschedule(x, D, '09:00', { prevId: null, fallback: '12:00' }).newTime, '12:00');
    assert.equal(app.dropReschedule(x, D, '12:00', { prevId: null, fallback: '18:00' }).newTime, '18:00');
});

test('同一天往後拖：先補位再接在前一項後面，不重疊也不留空檔', () => {
    const app = makeApp(lib, [t('a', '08:00'), t('b', '08:30'), t('c', '09:00')]);
    const a = app.tasks[0];
    app.dropReschedule(a, D, '08:00', { prevId: 'b' });
    assert.deepEqual(times(app), { a: '08:30', b: '08:00', c: '09:00' });
});

test('往前拖：後面重疊或相連的任務依序往後推，遇到空檔即停', () => {
    const app = makeApp(lib, [t('a', '08:00'), t('b', '08:30'), t('c', '09:00'), t('z', '11:00')]);
    const c = app.tasks[2];
    app.dropReschedule(c, D, '09:00', { prevId: 'a' });
    assert.deepEqual(times(app), { a: '08:00', b: '09:00', c: '08:30', z: '11:00' });
});

test('拖到時段最前面且該時段已有任務：原有任務順延接在後面', () => {
    const app = makeApp(lib, [t('p', '12:00', '30plus'), t('q', '13:00'), t('x', '09:00')]);
    app.saveMealSettings(EARLY_MEALS);   // v8.9.0：用餐時段移到清晨，不影響這裡的拖曳規則
        const x = app.tasks[2];
    app.dropReschedule(x, D, '09:00', { prevId: null, fallback: '12:00' });
    assert.deepEqual(times(app), { p: '12:30', q: '13:30', x: '12:00' });
});
