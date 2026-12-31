// v8.24.0：同義任務可以重疊，時間只算一次
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const plain = v => JSON.parse(JSON.stringify(v));
const DAY = '2099-01-05';
const task = (id, time, x = {}) => ({ id, title: id, date: DAY, time, estimatedTime: '30plus', blocks: 2, category: 'life', taskType: 'goal', completed: false, tags: [], ...x });
const event = (id, time, end, x = {}) => task(id, time, { estimatedTime: '30plus', gcal: { calendarId: 'c', eventId: id, end }, ...x });
const mk = tasks => {
    const app = makeApp(lib, tasks);
    app.renderTimeBar = app.renderTasks = app.updateUI = app.showNotification = () => {};
    return app;
};

test('同義的活動不擋；不同義、盥洗、睡眠照樣擋', () => {
    const list = [event('球隊', '14:00', '16:00', { syn: 's1' }), task('運動', null, { syn: 's1' }), task('讀書', null)];
    assert.equal(lib.scheduleError(list, DAY, '14:30', 60, '運動'), '');
    assert.match(lib.scheduleError(list, DAY, '14:30', 60, '讀書'), /時間固定/);
    assert.match(lib.scheduleError(list, DAY, '14:30', 60), /時間固定/);
    const eat = [task('吃飯', null, { syn: 'meal' })];
    assert.equal(lib.scheduleError(eat, DAY, '12:00', 60, '吃飯'), '');
    assert.match(lib.scheduleError(eat, DAY, '22:00', 60, '吃飯'), /盥洗/);
    assert.match(lib.scheduleError(eat, DAY, '23:30', 60, '吃飯'), /睡眠/);
});

test('聚餐預設等於三餐；取消後照一般活動把用餐往後推；課程也能設', () => {
    const lunch = t => lib.busyBlocksOn([t], DAY).find(b => b.meal === 'lunch').start;
    assert.equal(lib.synOf(event('聚餐', '12:00', '13:00')), 'meal');
    assert.equal(lunch(event('聚餐', '12:00', '13:00')), 720);
    assert.equal(lunch(event('聚餐', '12:00', '13:00', { syn: '' })), 780);
    assert.equal(lunch(event('慶生', '12:00', '13:00', { syn: 'meal' })), 720);
});

test('設同義：同名活動一起設、兩組合併、取消', () => {
    const app = mk([event('球隊1', '14:00', '16:00', { title: '球隊' }), event('球隊2', '14:00', '16:00', { title: '球隊', date: '2099-01-12' }), task('運動', '14:00'), task('跑步', '09:00', { syn: 'x' }), task('慢跑', '09:00', { syn: 'x' })]);
    app.setSynonyms(['球隊1', '運動']);
    const syn = id => lib.synOf(app.getTaskById(id));
    assert.ok(syn('運動')); assert.equal(syn('球隊2'), syn('運動')); assert.notEqual(syn('跑步'), syn('運動'));
    app.setSynonyms(['運動', '跑步']);
    assert.equal(new Set(['球隊1', '球隊2', '運動', '跑步', '慢跑'].map(syn)).size, 1);
    app.clearSynonyms(['球隊1']);
    assert.equal(syn('球隊2'), ''); assert.ok(syn('運動'));
    assert.equal(syn('運動'), syn('跑步'));
});

test('重排：同義的疊著不動；騰位置時也不拆開', () => {
    const pair = [task('A', '10:00', { syn: 's' }), task('B', '10:00', { syn: 's' })];
    assert.deepEqual(plain(lib.planOverlapReflow(pair, DAY)), { moves: [], unplaced: [] });
    assert.equal(lib.planOverlapReflow([pair[0], task('B', '10:00')], DAY).moves.length, 1);
    const r = lib.planOverlapReflow([...pair, task('C', '10:30')], DAY);
    assert.deepEqual(plain(r.moves.map(m => [m.task.id, m.to])), [['C', '11:00']]);
    assert.equal(lib.overlappingTasks(pair, DAY, '10:00', 60, 'A').length, 0);
});

test('拖曳：同義的不讓位，其他的照樣讓；被推開的一對仍疊在一起', () => {
    const a = task('A', '09:00', { syn: 's' });
    assert.equal(lib.planDragSlide([a, task('B', '14:00', { syn: 's' })], a, DAY, 840).moves.length, 0);
    assert.equal(lib.planDragSlide([a, task('B', '14:00')], a, DAY, 840).moves.length, 1);
    const x = task('X', '09:00'), r = lib.planDragSlide([x, a, task('A2', '14:00', { syn: 's' }), task('B', '14:00', { syn: 's' })].filter(t => t.id !== 'A'), x, DAY, 830);
    assert.equal(new Set(r.moves.map(m => m.to)).size, 1);
});

test('時間只算一次：完全、部分重疊；不重疊與不同義照加', () => {
    const at = (time, syn = 's') => task('x' + time + syn, time, { syn });
    assert.equal(lib.plannedOnce([event('球隊', '14:00', '16:00', { syn: 's' }), at('14:30')]), 120);
    assert.equal(lib.plannedOnce([event('球隊', '14:00', '16:00', { syn: 's' }), at('15:30')]), 150);
    assert.equal(lib.plannedOnce([event('球隊', '14:00', '16:00', { syn: 's' }), at('17:00')]), 180);
    assert.equal(lib.plannedOnce([event('球隊', '14:00', '16:00', { syn: 's' }), at('14:30', 'z')]), 180);
    assert.equal(lib.plannedOnce([at('14:00'), { ...at('14:00'), id: 'b' }, { ...at('14:00'), id: 'c' }]), 60);
});

test('統計：實際用時重疊的只算一次；計時只到 30 分的不多扣', () => {
    const done = (t, actualTime) => ({ ...t, completed: true, actualTime, completedDate: DAY, completedAt: new Date(`${DAY}T16:00:00`).toISOString() });
    const run = (...l) => lib.buildWeeklyStats(l, [], DAY, DAY).actual;
    const e = event('球隊', '14:00', '16:00', { syn: 's' }), t = task('運動', '14:30', { syn: 's' });
    assert.equal(run(done(e, 120), done(t, 60)), 120);
    assert.equal(run(done(e, 30), done(t, 60)), 60);
    assert.equal(run(done(e, 120), done({ ...t, syn: '' }, 60)), 180);
    const w = [...lib.weeklyShares([done(e, 120), done(t, 60)]).values()][0];
    assert.equal(w.min.life, 120); assert.equal(w.n, 2);
});

test('當天計畫：聚餐蓋住午餐的部分只算一次；下一次迴圈、新匯入的同名活動沿用', () => {
    const app = mk([event('聚餐', '12:00', '13:00')]), base = mk([]).planOfDay(DAY).min.生活;
    assert.equal(app.planOfDay(DAY).min.生活, base - 40 + 60);
    const cfg = { category: 'life' }, ev = (id, d) => ({ id, summary: '球隊', start: { dateTime: `${d}T14:00:00+08:00` }, end: { dateTime: `${d}T16:00:00+08:00` } });
    app.gcalApply('c', [ev('e1', DAY)], DAY, '2099-02-01', cfg);
    app.setSynonyms([app.tasks.find(t => t.title === '球隊').id, '聚餐'], true);
    app.gcalApply('c', [ev('e1', DAY), ev('e2', '2099-01-12')], DAY, '2099-02-01', cfg);
    const team = app.tasks.filter(t => t.title === '球隊');
    assert.deepEqual(plain(team.map(t => t.syn)), ['meal', 'meal']);
});
