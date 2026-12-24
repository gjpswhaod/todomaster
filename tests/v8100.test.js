// v8.10.0 週視圖（重疊方塊並排、和日視圖共用時段）、月視圖格子（固定行程照列、30 分鐘以上文字）
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const D = '2099-01-05';
const T = (id, time, extra = {}) => ({ id, title: id, description: '', date: D, time, estimatedTime: '30min', blocks: null, category: 'career', tags: [], recurring: null, completed: false, ...extra });
const B = n => ({ estimatedTime: '30plus', blocks: n });
const plain = x => JSON.parse(JSON.stringify(x));

test('splitColumns：重疊的並排、首尾相接的不算重疊、互不相干的各自滿寬', () => {
    const r = plain(lib.splitColumns([{ id: 'c', start: 90, end: 120 }, { id: 'a', start: 0, end: 60 }, { id: 'b', start: 30, end: 90 }, { id: 'd', start: 60, end: 80 }]));
    assert.deepEqual(r.map(x => [x.id, x.lane, x.lanes]), [['a', 0, 2], ['b', 1, 2], ['d', 0, 2], ['c', 0, 1]]);
    assert.deepEqual(plain(lib.splitColumns([])), []);
});

test('monthCellTitles：只列 30 分鐘以上，最多 3 個，時間長的優先', () => {
    const items = [T('mini', '08:00', { estimatedTime: '10min' }), T('half', '09:00'), T('two', '10:00', B(2)), T('nc', null, { estimatedTime: 'non-continuous' }), T('four', '13:00', B(4)), T('class', '15:00', { course: { name: 'x', end: '16:50' }, ...B(4) })]
        .map(t => ({ t, est: false }));
    assert.deepEqual(plain(lib.monthCellTitles(items).map(x => x.t.id)), ['four', 'class', 'two']);
    assert.deepEqual(plain(lib.monthCellTitles(items.slice(0, 2)).map(x => x.t.id)), ['half']);
});

test('隱藏已完成時：日、週、月視圖都保留完成的固定行程與一般任務（v8.10.1），只變暗', () => {
    const app = makeApp(lib, [
        T('done', '09:00', { completed: true }), T('todo', '10:00'),
        T('class', '13:00', { course: { name: 'x', end: '14:00' }, completed: true }),
        T('event', '15:00', { gcal: { end: '16:00', color: '#039be5' }, completed: true })
    ]);
    app.showCompleted = false;
    assert.deepEqual(plain(app._tasksOnDate(D).map(t => t.id)), ['done', 'todo', 'class', 'event']);
    const { busy, timed } = app._dayBlocks(D, []);
    assert.deepEqual(plain(timed.map(s => s.t.id)), ['done', 'todo']);
    assert.deepEqual(plain(busy.filter(b => b.kind === 'fixed').map(b => b.task.id)), ['class', 'event']);
    assert.equal(app._clockColor(app.tasks[2]), '#8b5cf6');
    assert.equal(app._clockColor(app.tasks[3]), '#039be5');
});
