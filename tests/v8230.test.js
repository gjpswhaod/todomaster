// v8.23.0：迴圈未來各次可拖動、各自記備註；「接下來」含用餐、盥洗、活動、課程、睡覺
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const D = '2099-01-05', NEXT = '2099-01-06', D3 = '2099-01-07';   // 週一起
const plain = x => JSON.parse(JSON.stringify(x));
const min = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const T = (id, time, extra = {}) => ({ id, title: id, description: '', date: D, time, estimatedTime: '30min', blocks: null, category: 'career', tags: [], recurring: null, completed: false, ...extra });
const R = (extra = {}, rec = {}) => T('r', '08:00', { description: '1-5', recurring: { enabled: true, interval: 1, mode: 'fixed', completedCount: 0, anchorDate: D, ...rec }, ...extra });
const make = tasks => { const app = makeApp(lib, tasks); app._nowSlot = () => ({ today: '2099-01-01', nowMin: 0 }); return app; };
const seg = (id, n) => ({ dataset: { id, est: String(n) } });
const drag = (app, n, from, to, time) => {
    const t = app._dragTask(seg('r', n), from), p = app._dragPlan(t, to, min(time));
    app._applyEstDrag(t, p);
    return p;
};
const proj = (app, to = '2099-01-09') => [...app.projectRecurrences(D, to)].flatMap(([d, l]) => l.map(x => [x.n, d, x.task.time])).sort((a, b) => a[0] - b[0]);
const finish = (app, id) => {
    const t = app.getTaskById(id);
    app.updateTask(id, { completed: true, completedAt: `${t.date}T04:00:00Z`, completedDate: t.date });
    app.createNextRecurringTask(t);
    return app.tasks[app.tasks.length - 1];
};

test('拖動第 2 次：只改那一次的時刻與日期，其他次與排程基準不變', () => {
    const app = make([R({}, { interval: 2 })]);   // 1/5、1/7、1/9、1/11
    drag(app, 2, D3, '2099-01-08', '14:00');
    assert.deepEqual(plain(app.tasks[0].recurring.times), { 2: '14:00' });
    assert.deepEqual(plain(app.tasks[0].recurring.dates), { 2: '2099-01-08' });
    assert.deepEqual([app.tasks[0].date, app.tasks[0].time], [D, '08:00']);
    assert.deepEqual(proj(app, '2099-01-11'), [[2, '2099-01-08', '14:00'], [3, '2099-01-09', '08:00'], [4, '2099-01-11', '08:00']]);
    const next = finish(app, 'r');
    assert.deepEqual([next.id, next.date, next.time, next.recurring.anchorDate], ['r~1', '2099-01-08', '14:00', D3]);
    assert.equal('dates' in next.recurring, false);
    const third = finish(app, 'r~1');
    assert.deepEqual([third.date, third.time], ['2099-01-09', '08:00']);
});

test('拖回原本的日期與平常時刻＝取消指定', () => {
    const app = make([R({}, { interval: 2, times: { 2: '14:00' }, dates: { 2: '2099-01-08' } })]);
    drag(app, 2, '2099-01-08', D3, '08:00');
    assert.equal('times' in app.tasks[0].recurring || 'dates' in app.tasks[0].recurring, false);
});

test('日期限制在前後兩次之間；群組只能改時刻', () => {
    const app = make([R({}, { interval: 2 })]);
    const p = drag(app, 3, '2099-01-09', D, '10:00');
    assert.deepEqual([p.date, p.time, p.bounded], [D3, '10:00', true]);
    const g = make([R({ groupId: 'g', groupOrder: 1 })]);
    const q = drag(g, 2, NEXT, '2099-01-08', '10:00');
    assert.deepEqual([q.date, q.bounded], [NEXT, true]);
    assert.equal('dates' in g.tasks[0].recurring, false);
    assert.deepEqual(plain(g.tasks[0].recurring.times), { 2: '10:00' });
});

test('拖到有別的任務（含目前這一次）的時段 → 那個任務讓位', () => {
    const app = make([R(), T('a', '09:00', { date: NEXT })]);
    const p = drag(app, 2, NEXT, NEXT, '09:00');
    assert.deepEqual(plain(p.moves.map(m => m.task.id)), ['a']);
    assert.notEqual(app.getTaskById('a').time, '09:00');
    const same = app._dragPlan(app._dragTask(seg('r', 2), NEXT), D, min('08:00'));
    assert.deepEqual(plain(same.moves.map(m => m.task.id)), ['r']);
});

test('依完成日順延：拖過的那次用指定日；比完成日還早就不用', () => {
    const rec = { mode: 'auto', interval: 3, dates: { 2: NEXT } };
    assert.equal(finish(make([R({}, rec)]), 'r').date, NEXT);
    const late = make([R({}, rec)]), t = late.tasks[0];
    late.updateTask('r', { completed: true, completedAt: '2099-01-10T04:00:00Z', completedDate: '2099-01-10' });
    late.createNextRecurringTask(t);
    assert.equal(late.tasks[1].date, '2099-01-13');
});

test('備註：各次各自的備註，輪到才換上；沒指定的回到平常備註', () => {
    const app = make([R({}, { notes: { 2: '6-9', 3: '10-14' } })]);
    const tasks = [...app.projectRecurrences(D, '2099-01-08')].map(([, l]) => l[0].task.description);
    assert.deepEqual(tasks, ['6-9', '10-14', '1-5']);
    const b = finish(app, 'r');
    assert.equal(b.description, '6-9');
    assert.equal(b.recurring.baseNote, '1-5');
    assert.deepEqual(plain(b.recurring.notes), { 3: '10-14' });
    const c = finish(app, b.id), d = finish(app, c.id);
    assert.deepEqual([c.description, d.description], ['10-14', '1-5']);
    assert.equal('baseNote' in d.recurring || 'notes' in d.recurring, false);
});

test('取消完成：下一次有自己的備註、日期時照樣收回；改過就留著', () => {
    const rec = { interval: 2, notes: { 2: '6-9' }, dates: { 2: '2099-01-08' } };
    const app = make([R({}, rec)]);
    finish(app, 'r');
    app._undoNextRecurring(app.getTaskById('r'));
    assert.equal(app.getTaskById('r~1'), undefined);
    finish(app, 'r').description = '改過';
    app._undoNextRecurring(app.getTaskById('r'));
    assert.ok(app.getTaskById('r~1'));
});

test('兩台裝置各改不同次的備註 → 合併時都留著', () => {
    const base = R({}, { notes: { 2: 'a' } }), l = R({}, { notes: { 2: 'a', 3: 'b' } }), r = R({}, { notes: { 2: 'c' } });
    assert.deepEqual(plain(lib.mergeFieldValue('recurring', l.recurring, r.recurring, base.recurring, true, true).notes), { 2: 'c', 3: 'b' });
});

test('接下來：活動、課程、用餐盥洗、睡覺依時刻插進任務', () => {
    const app = make([
        T('pin', null, { pinned: 'top' }), T('a', '09:00'), T('b', '13:30'), T('none', null),
        T('k', '10:00', { course: { name: '課', end: '11:50' } }), T('g', '15:00', { gcal: { end: '16:00' } }), T('done', '08:00', { course: { name: '課', end: '08:50' }, completed: true })
    ]);
    const at = (h, m) => new Date(2099, 0, 5, h, m).getTime();
    const names = () => plain(app.upcomingItems().map(x => x.t ? x.t.id : x.meal || 'sleep'));
    app._now = () => app._t;
    app.upcomingTasks = () => ['pin', 'a', 'b', 'none'].map(id => app.getTaskById(id));
    app._t = at(8, 30);
    assert.deepEqual(names(), ['pin', 'a', 'k', 'lunch', 'b', 'g', 'dinner', 'wash', 'sleep', 'none']);
    app._t = at(12, 10);   // 午餐時段中仍列出
    assert.deepEqual(names().slice(0, 4), ['pin', 'a', 'lunch', 'b']);
    app.timeNow = () => ({ k: '生活', n: '午餐', s: app._t });   // 正在計時午餐 → 不再列
    assert.equal(names().includes('lunch'), false);
    app.timeNow = () => ({ k: '睡覺', s: app._t });
    assert.equal(names().includes('sleep'), false);
});
