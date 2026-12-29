// v8.17.0 拖曳讓位、迴圈個別時刻、獎勵實際時間、睡眠時間設定
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const D = '2099-01-05', NEXT = '2099-01-06';
const plain = x => JSON.parse(JSON.stringify(x));
const T = (id, time, extra = {}) => ({ id, title: id, date: D, time, estimatedTime: '30min', blocks: null, category: 'career', tags: [], recurring: null, completed: false, ...extra });
const B = n => ({ estimatedTime: '30plus', blocks: n });
const min = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const plan = (tasks, id, time, now = -1, run = null) => {
    const r = plain(lib.planDragSlide(tasks, tasks.find(t => t.id === id), D, min(time), now, run));
    return { moves: Object.fromEntries(r.moves.map(m => [m.task.id, m.to])), stuck: r.stuck.map(t => t.id) };
};

test('讓位：重疊的滑到最近空位，連著的跟著推，空檔吸收後停', () => {
    const tasks = [T('x', '20:00'), T('a', '09:00'), T('b', '09:30'), T('c', '10:30')];
    assert.deepEqual(plan(tasks, 'x', '14:00'), { moves: {}, stuck: [] });
    // 落在 9:00：a 往前 30 分有空位（8:30）→ 只動 a
    assert.deepEqual(plan(tasks, 'x', '09:00'), { moves: { a: '08:30' }, stuck: [] });
    // 現在 9:00：不能往前 → a、b 依序往後，10:00–10:30 吸收，c 不動
    assert.deepEqual(plan(tasks, 'x', '09:00', min('09:00')), { moves: { a: '09:30', b: '10:00' }, stuck: [] });
    // 夾在兩個中間：一個往前、一個往後
    const mid = [T('x', '20:00', B(2)), T('a', '14:00', B(2)), T('b', '15:00', B(2))];
    assert.deepEqual(plan(mid, 'x', '14:30').moves, { a: '13:30', b: '15:30' });
});

test('讓位：跳過用餐與課程；執行中與完成的不動；不會滑進過去', () => {
    const tasks = [T('x', '20:00', B(2)), T('a', '11:00', B(2)), T('k', '13:00', { course: { name: '課', end: '13:50' } })];
    // 11:00 放 x、現在 11:00：a 往後要跳過午餐 12:00–12:40（12:40–13:00 不夠放）和課 → 13:50
    assert.deepEqual(plan(tasks, 'x', '11:00', min('11:00')).moves, { a: '13:50' });
    const run = [T('x', '20:00'), T('r', '14:00'), T('d', '15:00', { completed: true })];
    assert.deepEqual(plan(run, 'x', '14:00', -1, 'r'), { moves: {}, stuck: [] });
    assert.deepEqual(plan(run, 'x', '15:00'), { moves: {}, stuck: [] });
});

test('讓位：隨機排程下不會互撞、不撞不可排時段、不改動任務', () => {
    let seed = 7;
    const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const hit = (a, b) => a[0] < b[1] && b[0] < a[1];
    for (let i = 0; i < 400; i++) {
        const tasks = [];
        for (let m = 360; m < 1350;) { m += rnd(4) * 15; const n = 1 + rnd(3); if (m + n * 30 > 1380) break;
            const t = T('t' + tasks.length, String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'), n > 1 ? B(n) : {});
            if (!lib.scheduleError([], D, t.time, n * 30)) tasks.push(t);
            m += n * 30; }
        if (tasks.length < 2) continue;
        const busy = plain(lib.busyBlocksOn(tasks, D)).map(b => [b.start, b.end]);
        const x = tasks[rnd(tasks.length)], len = t => lib.getTaskPlannedMinutes(t);
        const s = 360 + rnd(60) * 15;
        if (lib.scheduleError([], D, `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`, len(x))) continue;
        const now = rnd(2) ? Math.min(s, 360 + rnd(40) * 15) : -1, snap = JSON.stringify(tasks);
        const r = lib.planDragSlide(tasks, x, D, s, now);
        assert.equal(JSON.stringify(tasks), snap);
        const to = new Map(plain(r.moves).map(m => [m.task.id, min(m.to)])), stuck = r.stuck.map(t => t.id);
        const pos = tasks.filter(t => !stuck.includes(t.id)).map(t => { const st = t === x ? s : to.get(t.id) ?? min(t.time); return [st, st + len(t), t.id]; });
        for (const [id, st] of to) { assert.ok(st >= now, id); assert.ok(!busy.some(b => hit(b, pos.find(p => p[2] === id))), `${i} ${id} 撞到不可排時段`); }
        pos.forEach((p, a) => pos.slice(a + 1).forEach(q => assert.ok(!hit(p, q), `${i}：${p} 撞 ${q}`)));
    }
});

test('拖曳：放回原位不動別人；確認後才寫入拖動的與讓位的', () => {
    const app = makeApp(lib, [T('x', '20:00'), T('a', '09:00'), T('b', '20:00')]);
    app._nowSlot = () => ({ today: '2099-01-01', nowMin: 0 });
    assert.deepEqual(plain(app._dragPlan(app.tasks[0], D, min('20:00')).moves), []);
    const p = app._dragPlan(app.tasks[0], D, min('09:00'));
    assert.deepEqual(app.tasks.map(t => t.time), ['20:00', '09:00', '20:00']);
    app._applyDrag('x', p);
    assert.deepEqual(app.tasks.map(t => t.time), ['09:00', '09:30', '20:00']);
});

const rec = extra => ({ recurring: { enabled: true, interval: 1, mode: 'fixed', completedCount: 0, anchorDate: D, ...extra } });

test('迴圈個別時刻：第 1 次 8:00、第 2 次 13:00、第 3 次 19:00，之後回到平常時刻', () => {
    const app = makeApp(lib, [T('r', '08:00', rec({ times: { 2: '13:00', 3: '19:00' } }))]);
    const proj = app.projectRecurrences(D, '2099-01-08');
    assert.deepEqual([...proj].map(([d, l]) => [d, l[0].n, l[0].task.time]), [[NEXT, 2, '13:00'], ['2099-01-07', 3, '19:00'], ['2099-01-08', 4, '08:00']]);
    const seen = [];
    let cur = app.tasks[0];
    for (let i = 0; i < 3; i++) {
        app.updateTask(cur.id, { completed: true });
        app.createNextRecurringTask(cur);
        cur = app.tasks[app.tasks.length - 1];
        seen.push([cur.date, cur.time]);
    }
    assert.deepEqual(seen, [[NEXT, '13:00'], ['2099-01-07', '19:00'], ['2099-01-08', '08:00']]);
    assert.equal('times' in cur.recurring || 'baseTime' in cur.recurring, false);
});

test('迴圈個別時刻：次數上限可調，0＝不用；沒有平常時刻也能回到不指定', () => {
    const t = T('r', '08:00', rec({ times: { 2: '13:00', 3: '19:00' } }));
    assert.equal(lib.recurTimeFor(t, 3, 1), '08:00');
    assert.equal(lib.recurTimeFor(t, 2, 0), '08:00');
    const none = T('n', null, rec({ times: { 2: '13:00' } }));
    const nx = plain(lib.nextRecurTime(none));
    assert.equal(nx.time, '13:00');
    assert.equal(nx.rec.baseTime, null);
    assert.equal(lib.nextRecurTime({ ...none, time: nx.time, recurring: { ...nx.rec, completedCount: 1 } }).time, null);
    const v = { ...lib.THRESHOLD_DEFAULTS, recurTimes: 8 };
    assert.notEqual(lib.thresholdError(v), '');
    assert.equal(lib.thresholdError({ ...v, recurTimes: 0 }), '');
});

test('獎勵：記下實際起訖，跨午夜分兩天；App 中途被關掉以預定長度補記', () => {
    const app = makeApp(lib);
    app.deviceId = 'A';
    const at = (d, h, m) => new Date(2099, 0, d, h, m).getTime();
    app._now = () => at(5, 12, 0);
    app.logReward(at(5, 10, 0), at(5, 10, 12), 5, '散步');
    app.logReward(at(5, 23, 55), at(6, 0, 5), 10, '看書');
    assert.deepEqual(plain(lib.rewardSpansOn(app.catalog.reward, D)).map(x => [x.start, x.end]), [[600, 612], [1435, 1440]]);
    assert.deepEqual(plain(lib.rewardSpansOn(app.catalog.reward, NEXT)).map(x => [x.start, x.end]), [[0, 5]]);
    assert.match(lib.rewardSpansOn(app.catalog.reward, D)[0].label, /10:00–10:12 散步（獎勵 12 分鐘，預定 5 分鐘）/);
    lib.localStorage.setItem('todoRewardRun', JSON.stringify({ s: at(5, 11, 0), min: 10, title: '伸展' }));
    app._rewardRecover();
    app._rewardRecover();
    assert.equal(lib.rewardSpansOn(app.catalog.reward, D).filter(x => x.title === '伸展').length, 1);
    // 其他寫入不會弄丟紀錄
    app._saveRewardDev(app._rewardDev());
    assert.equal(lib.rewardSpansOn(app.catalog.reward, D).length, 3);
});

test('睡眠時間：可調、可晚於午夜；睡眠時段中不能改', () => {
    const app = makeApp(lib);
    app.sleepStatus = () => ({ quiet: false });
    try {
        assert.notEqual(lib.sleepSettingsError({ start: '12:00', end: '06:00' }), '');
        assert.notEqual(lib.sleepSettingsError({ start: '04:00', end: '05:00' }), '');
        assert.match(app.saveMealSettings({}, { start: '22:30', end: '06:00' }), /盥洗.*重疊/);
        assert.equal(app.saveMealSettings({}, { start: '00:30', end: '07:30' }), '');
        assert.deepEqual([0, 29, 30, 449, 450, 1439].map(lib.isSleepMinute), [false, false, true, true, false, false]);
        assert.equal(lib.sleepDayOf(new Date(2099, 0, 6, 0, 10)), D);
        assert.equal(lib.scheduleError([], D, '23:15', 30), '');
        assert.match(lib.scheduleError([], D, '00:15', 30), /超過 00:30/);
        assert.match(lib.scheduleError([], D, '07:00', 30), /00:30–07:30/);
        assert.deepEqual(plain(lib.weekHourRange([])), { lo: 7, hi: 24 });
        const st = lib.TodoApp.prototype.sleepStatus;
        app.runningTaskId = null;
        assert.equal(st.call(app, new Date(2099, 0, 6, 0, 40)).locked, true);
        assert.equal(st.call(app, new Date(2099, 0, 5, 23, 30)).quiet, false);
        // 緩衝：入睡前就在做的任務，25 分鐘內可以做完
        app.tasks = [T('r', '23:30')];
        app.runningTaskId = 'r';
        lib.localStorage.setItem('todoRunningSince', String(new Date(2099, 0, 5, 23, 50).getTime()));
        lib.localStorage.removeItem('todoSleepBuffer');
        assert.equal(st.call(app, new Date(2099, 0, 6, 0, 40)).buffer.taskId, 'r');
        assert.equal(st.call(app, new Date(2099, 0, 6, 0, 56)).locked, true);
        app.sleepStatus = () => ({ quiet: true });
        assert.match(app.saveMealSettings({}, { start: '01:00', end: '07:30' }), /不能改/);
        assert.equal(app.saveMealSettings({ lunch: { start: '12:30', min: 40 } }), '');
    } finally { lib.applyMealCatalog(null); lib.localStorage.clear(); }
    assert.equal(lib.isSleepMinute(23 * 60), true);
});
