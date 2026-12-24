// v8.9.16 一鍵重排可挪動不重疊的任務、存摺上限 30 分鐘、提早勾選的日曆活動／課程不再佔時間
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const D = '2099-01-05';
const base = { title: 't', description: '', date: D, estimatedTime: '30min', blocks: null, category: 'career', tags: [], recurring: null, completed: false };
const T = (id, time, extra = {}) => ({ ...base, id, title: id, time, ...extra });
const B = n => ({ estimatedTime: '30plus', blocks: n });
const plain = x => JSON.parse(JSON.stringify(x));
const moves = r => plain(r.moves.map(m => [m.task.id, m.from, m.to, !!m.shifted]));
const min = hm => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
const at = (hm, date = D) => new Date(`${date}T${hm}:00`).toISOString();
const course = (id, start, end, extra = {}) => T(id, start, { course: { name: id, end }, ...B(4), ...extra });

test('空檔夠大 → 不動其他任務', () => {
    const r = lib.planOverlapReflow([T('a', '19:00'), T('b', '19:10'), T('c', '20:30')], D, 18 * 60 + 40);
    assert.deepEqual(moves(r), [['b', '19:10', '19:30', false]]);
});

test('空檔太零碎 → 挪動不重疊的任務，挪最少項', () => {
    // 19:00–22:00：a 19:00、c 20:00、d 21:00 各 30 分 → 空檔都只有 30 分；x 需要 60 分
    const r = lib.planOverlapReflow([T('a', '19:00'), T('x', '19:10', B(2)), T('c', '20:00'), T('d', '21:00')], D, 19 * 60);
    assert.equal(r.unplaced.length, 0);
    assert.deepEqual(moves(r), [['x', '19:10', '19:30', false], ['c', '20:00', '20:30', true]]);
});

test('執行中與已經開始的任務不挪；總空檔不夠 → 排不下，其他任務不動', () => {
    const list = [T('run', '19:30'), T('x', '19:40', B(4)), T('c', '20:30')];
    const r = lib.planOverlapReflow(list, D, 19 * 60 + 10, 'run');
    assert.deepEqual(moves(r), []);
    assert.deepEqual(plain(r.unplaced.map(t => t.id)), ['x']);
});

test('同一段擠不下 → 把任務移到別段空檔', () => {
    // 現在 16:00：16:00–18:00（a 17:00）、18:30–22:00（b 19:00、c 20:30）；x 210 分只放得進晚上那段
    const r = lib.planOverlapReflow([T('a', '17:00'), T('x', '17:10', B(7)), T('b', '19:00'), T('c', '20:30')], D, 16 * 60);
    assert.equal(r.unplaced.length, 0);
    assert.equal(r.moves.find(m => m.task.id === 'x').to, '18:30');
    assert.deepEqual(plain(r.moves.filter(m => m.shifted).map(m => m.task.id)), ['b', 'c']);
});

test('隨機排程：重排後不互相重疊、不撞不可排時段、不早於現在；排不下的保留原時刻', () => {
    let seed = 7;
    const rnd = n => Math.floor((seed = (seed * 48271) % 2147483647) / 2147483647 * n);
    let shiftedRuns = 0;
    for (let i = 0; i < 400; i++) {
        const now = rnd(4) ? 6 * 60 + rnd(900) : -1;
        const hm = () => { const m = 6 * 60 + rnd(960); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
        const tasks = Array.from({ length: 4 + rnd(9) }, (_, k) => T(`t${k}`, hm(), rnd(2) ? B(1 + rnd(5)) : {}));
        tasks.push(course('c', '14:00', '15:52'));
        const run = rnd(3) ? null : 't0';
        const r = lib.planOverlapReflow(tasks, D, now, run);
        if (r.moves.some(m => m.shifted)) shiftedRuns++;
        const to = new Map(r.moves.map(m => [m.task.id, m.to]));
        const bad = new Set(r.unplaced.map(t => t.id));
        assert.equal(to.has('t0') && run === 't0', false);
        const pos = tasks.filter(t => t.id !== 'c' && !bad.has(t.id)).map(t => {
            const s = min(to.get(t.id) || t.time);
            if (to.has(t.id)) assert.ok(s >= now, `${t.id} 早於現在`);
            return { id: t.id, s, e: s + lib.getTaskPlannedMinutes(t) };
        }).sort((a, b) => a.s - b.s);
        for (let k = 1; k < pos.length; k++) assert.ok(pos[k].s >= pos[k - 1].e, `第 ${i} 組 ${pos[k - 1].id}／${pos[k].id} 重疊`);
        const busy = lib.busyBlocksOn(tasks, D);
        for (const p of pos) if (p.id !== run) assert.ok(!busy.some(b => p.s < b.end && p.e > b.start), `第 ${i} 組 ${p.id} 撞不可排時段`);
        for (const id of bad) assert.equal(to.has(id), false);
    }
    assert.ok(shiftedRuns > 10);
});

test('存摺上限 30 分鐘', () => {
    assert.equal(lib.REWARD_BANK_MAX, 30);
});

test('提早勾選的課只佔到勾選的時刻；時鐘仍畫完整時段；取消勾選恢復', () => {
    const c = course('c', '14:00', '16:00');
    const fixed = (t, ...a) => plain(lib.busyBlocksOn([t], D, ...a).filter(b => b.kind === 'fixed').map(b => [b.start, b.end]));
    const done = { ...c, completed: true, completedAt: at('15:00') };
    assert.deepEqual(fixed(c), [[840, 960]]);
    assert.deepEqual(fixed(done), [[840, 900]]);
    assert.deepEqual(fixed(done, undefined, true), [[840, 960]]);
    assert.deepEqual(fixed({ ...done, completedAt: at('17:00') }), [[840, 960]]);      // 結束後才勾 → 不變
    assert.deepEqual(fixed({ ...done, completedAt: at('10:00') }), []);                // 開始前就勾 → 不佔時間
    assert.deepEqual(fixed({ ...done, completedAt: at('15:00', '2099-01-04') }), []);  // 前一天就勾
    assert.equal(lib.scheduleError([done], D, '15:00', 30), '');
    assert.notEqual(lib.scheduleError([c], D, '15:00', 30), '');
});

test('一鍵重排：課提早勾選 → 逾期任務直接排到現在', () => {
    const late = T('late', '09:00');
    const c = course('c', '14:00', '16:00');
    assert.deepEqual(moves(lib.planOverlapReflow([late, c], D, 15 * 60)), [['late', '09:00', '16:00', false]]);
    const done = { ...c, completed: true, completedAt: at('15:00') };
    assert.deepEqual(moves(lib.planOverlapReflow([late, done], D, 15 * 60)), [['late', '09:00', '15:00', false]]);
});

test('拖到提早勾選的活動後面 → 排到現在，不等活動結束時刻', () => {
    const mk = c => {
        const app = makeApp(lib, [c, T('x', '20:00'), T('y', '16:00')]);
        app._nowSlot = () => ({ today: D, nowMin: 15 * 60 + 10 });
        return app;
    };
    const drop = app => app.dropReschedule(app.getTaskById('x'), D, '20:00', { prevId: 'c' }).newTime;
    const c = course('c', '14:00', '16:00');
    assert.equal(drop(mk({ ...c })), '16:00');
    const app = mk({ ...c, completed: true, completedAt: at('15:00') });
    assert.equal(drop(app), '15:10');
    assert.equal(app.getTaskById('y').time, '16:00');
    assert.deepEqual(app.notifications, []);
});
