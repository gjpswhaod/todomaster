// v8.19.0 計時：切換點、補登、滑走、每週彙整、封存
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const plain = v => JSON.parse(JSON.stringify(v));
const MIN = 60000, today = lib.localDateStr();
const T0 = lib.dayMs('2026-12-28') + 9 * 60 * MIN;   // 週一 09:00
const mk = () => { let i = 0; return () => 'x' + (++i) + '_' + Math.random(); };
const put = (time, patch, at = 1) => { const o = { ...time }; for (const [k, v] of Object.entries(patch)) o[k] = { ...v, at }; return o; };
const brief = segs => plain(segs.map(x => `${Math.round((x.s - T0) / MIN)}-${Math.round((x.e - T0) / MIN)} ${x.k || '無'}${x.w ? '/' + x.w : ''}`));
const task = (id, extra = {}) => ({ id, title: id, category: 'career', estimatedTime: '30min', date: today, completed: false, tags: [], ...extra });
// 可控時鐘的 App
function timedApp(tasks, t = T0) {
    const app = makeApp(lib, tasks);
    app.t = t;
    app._now = () => app.t;
    app.sleepStatus = () => ({ quiet: false, locked: false, day: '2026-12-28' });
    app.segs = () => brief(lib.timeSegments(app.catalog.time, app.t));
    app.wait = m => { app.t += m * MIN; return app; };
    return app;
}

test('舊的名稱推測（只給 v8.19.2 的一次性轉換用）', () => {
    const k = (title, category, extra) => lib.legacyKindGuess({ title, category, ...extra });
    assert.equal(k('複習免疫', 'career'), '學業');
    assert.equal(k('回rp', 'recharge', { groupId: 'grp_reward' }), '輸出');
    assert.equal(k('看DC私訊／企劃旁觀', 'recharge'), '娛樂');
    assert.equal(k('閱讀課外書', 'recharge'), '輸入');
    assert.equal(k('運動或拉筋', 'life'), '身體');
    assert.equal(k('洗衣服', 'life'), '生活');
    assert.equal(k('週復盤', 'review'), '復盤');
    assert.equal(lib.legacyKindGuess({ title: 'a' }, { title: 'b', category: 'life' }), '生活');
});

test('執行就計時、一次只計一件事；獎勵、作息會停掉學業', () => {
    const app = timedApp([task('A'), task('B', { category: 'life' })]);
    app._setRunning('A'); app.wait(30);
    app._setRunning('B'); app.wait(10);
    app.renderTasks = () => {};
    app.startRoutine('睡覺'); app.wait(5);
    assert.deepEqual(app.segs(), ['0-30 學業', '30-40 生活', '40-45 睡覺']);
    assert.equal(app.runningTaskId, null);
    app._setRunning(null);                       // 停止任務不影響手動點的作息
    assert.equal(app.timeNow().k, '睡覺');
});

test('按錯 30 秒內改點不留紀錄；同一件事不重複記', () => {
    const app = timedApp([task('A'), task('B')]);
    app._setRunning('A'); app.wait(20);
    app._setRunning('B'); app.t += 10000;
    app._setRunning('A'); app.wait(20);
    assert.deepEqual(app.segs(), ['0-40 學業']);
});

test('完成任務同步停止計時，之後到下一件之前算未記錄（v8.19.3）', () => {
    for (const [gap, want] of [[4, ['0-30 學業', '30-34 無', '34-44 生活']], [6, ['0-30 學業', '30-36 無', '36-46 生活']]]) {
        const app = timedApp([task('A'), task('B', { category: 'life' })]);
        app._setRunning('A'); app.wait(30);
        app.updateTask('A', { completed: true });
        app.wait(gap)._setRunning('B'); app.wait(10);
        assert.deepEqual(app.segs(), want);
    }
});

test('多 block：每段各問一次；計時分鐘從上一段算起', () => {
    const app = timedApp([task('A', { estimatedTime: '30plus', blocks: 3 })]);
    app._setRunning('A'); app.wait(28);
    app.updateTask('A', { completedBlocks: 1, blockAt: [new Date(app.t).toISOString()] });
    assert.equal(lib.pendingSlips(app.catalog.time, app.t).length, 1);
    app.wait(12);
    assert.equal(app.trackedMinutes(app.getTaskById('A')), 12);
    app.updateTask('A', { completedBlocks: 2 });
    assert.equal(lib.pendingSlips(app.catalog.time, app.t).length, 2);
});

test('滑走：切到那段尾端、只問一次，之後的時間不算進滑走', () => {
    const app = timedApp([task('A'), task('B')]);
    app._renderSlipAsk = () => {};
    app._setRunning('A'); app.wait(40);
    app.updateTask('A', { completed: true });
    const [q] = lib.pendingSlips(app.catalog.time, app.t);
    app.answerSlip(q.id, 15, '通知');
    app.wait(3)._setRunning('B'); app.wait(20);
    assert.deepEqual(app.segs(), ['0-25 學業', '25-40 娛樂/通知', '40-43 無', '43-63 學業']);
    assert.equal(lib.pendingSlips(app.catalog.time, app.t).length, 0);
    app.wait(1);
    app.answerSlip(q.id, 10, '累了');           // 已回答的不能再切
    assert.equal(app.segs()[1], '25-40 娛樂/通知');
});

test('滑走超過整段 → 整段都是', () => {
    const app = timedApp([task('A')]);
    app._renderSlipAsk = () => {};
    app._setRunning('A'); app.wait(12);
    app._setRunning(null);
    app.answerSlip(lib.pendingSlips(app.catalog.time, app.t)[0].id, 60, '等AI');
    app.wait(5);
    assert.deepEqual(app.segs(), ['0-12 娛樂/等AI', '12-17 無']);
});

test('補登、覆蓋、切開、縮短；前後不受影響', () => {
    let time = {}; const id = mk();
    time = put(time, lib.switchTime(time, T0, { k: '學業' }, id));
    time = put(time, lib.switchTime(time, T0 + 60 * MIN, { k: '' }, id));
    time = put(time, lib.paintTime(time, T0 + 90 * MIN, T0 + 120 * MIN, { k: '生活' }, id));
    time = put(time, lib.paintTime(time, T0 + 50 * MIN, T0 + 70 * MIN, { k: '身體' }, id));
    assert.deepEqual(brief(lib.timeSegments(time, T0 + 130 * MIN)), ['0-50 學業', '50-70 身體', '70-90 無', '90-120 生活', '120-130 無']);
    const app = timedApp([]); app.catalog.time = time; app.t = T0 + 130 * MIN;
    const seg = lib.timeSegments(time, app.t)[3];
    assert.equal(app.editSegment(seg, seg.s, T0 + 100 * MIN, { k: '放鬆', n: '', w: '' }), '');
    assert.deepEqual(app.segs(), ['0-50 學業', '50-70 身體', '70-90 無', '90-100 放鬆', '100-130 無']);
    assert.match(app.editSegment(seg, seg.s, T0 + 999 * MIN, { k: '放鬆' }), /還沒到/);
    assert.match(app.editSegment(seg, seg.s, seg.s, { k: '放鬆' }), /晚於/);
});

test('補登更早的時間：最早的切換點以前可以往前補', () => {
    let time = put({}, lib.switchTime({}, T0, { k: '學業' }, mk()));
    time = put(time, lib.paintTime(time, T0 - 60 * MIN, T0 - 30 * MIN, { k: '生活' }, mk()));
    assert.deepEqual(brief(lib.timeSegments(time, T0 + 10 * MIN)), ['-60--30 生活', '-30-0 無', '0-10 學業']);
});

test('兩台裝置各自切換，合併後不重疊、兩邊結果相同', () => {
    const base = put({}, { a: { s: T0, k: '學業' } });
    const A = { ...base, b: { s: T0 + 10 * MIN, k: '生活', at: 5 } }, B = { ...base, c: { s: T0 + 20 * MIN, k: '娛樂', at: 6 }, a: { s: T0, k: '復盤', at: 9 } };
    const cat = time => lib.normalizeCatalog({ time });
    const m1 = lib.mergeCatalog(cat(A), cat(B), T0), m2 = lib.mergeCatalog(cat(B), cat(A), T0);
    const want = ['0-10 復盤', '10-20 生活', '20-30 娛樂'];
    assert.deepEqual(brief(lib.timeSegments(m1.time, T0 + 30 * MIN)), want);
    assert.deepEqual(brief(lib.timeSegments(m2.time, T0 + 30 * MIN)), want);
});

test('每週彙整：分母 168 小時、跨午夜切開、計畫只比完整的日子、滑走原因', () => {
    const d = lib.dayMs('2026-12-20'), h = 60 * MIN;
    const ev = [[0, '睡覺'], [7, '學業'], [10, '娛樂', '通知'], [11, '生活'], [23, '睡覺'], [31, '學業'], [33, '']];
    const time = Object.fromEntries(ev.map(([x, k, w], i) => ['e' + i, { s: d + x * h, k, ...(w ? { w } : {}), at: 1 }]));
    const catalog = lib.normalizeCatalog({ time, plan: { '2026-12-20': { min: { 學業: 300, 睡覺: 420 }, first: 420, at: 1 }, '2026-12-21': { min: { 學業: 300 }, first: 420, at: 1 } } });
    const r = lib.timeWeek(catalog, '2026-W52', d + 30 * 24 * h);
    assert.equal(r.span, 168 * 60);
    assert.deepEqual(plain(r.min), { 睡覺: 900, 學業: 300, 娛樂: 60, 生活: 720 });
    assert.deepEqual(plain(r.slip), { 通知: 60 });
    assert.equal(r.pd, 2);
    assert.deepEqual(plain(r.plan), { 學業: 600, 睡覺: 420 });
    assert.equal(r.act['學業'], 300);
    assert.equal(r.late, 0);
    const adv = lib.timeAdvice(r).join('\n');
    assert.match(adv, /未記錄/); assert.match(adv, /學業比計畫少 5h/); assert.match(adv, /看到|勿擾/);
});

test('等 AI 的小事：只列同科的 10 分鐘任務，沒有就給回想題', () => {
    const cur = task('c', { title: '複習免疫(三)' });
    const list = lib.smallThings([cur, task('1', { title: '免疫主動回想', estimatedTime: '10min' }), task('2', { title: '複習日文', estimatedTime: '10min' }), task('3', { title: '免疫共筆內容' })], cur);
    assert.equal(list.filter(x => x.startsWith('先開個頭')).length, 1);
    assert.match(list[0], /免疫主動回想/);
    assert.ok(lib.smallThings([], null).length >= 4);
});

test('封存：寫成功才移除，跨界的段接得上，舊裝置合併不會帶回來', async () => {
    const wk = n => lib.dayMs(lib.addDaysToDate(lib.shareWeekStart(today), -7 * n)), old = wk(7) + 60 * MIN, H = 60 * MIN;
    const app = makeApp(lib, []);
    app.cloud = { configured: true, now: () => Date.now(), markDirty() {} };
    app.catalog.time = { a: { s: old, k: '學業', at: 1 }, a2: { s: old + 2 * H, k: '生活', at: 1 }, gone: { s: old + H, del: 1, at: 1 }, b: { s: wk(1) + H, k: '復盤', at: 1 }, c: { s: Date.now() - H, k: '學業', at: 1 } };
    const before = plain(app.catalog), files = {};
    const repo = { fail: true,
        pull: async (_e, p) => (files[p] ? { sha: files[p].sha, text: files[p].text } : { missing: true }),
        push: async (text, sha, _m, p) => { if (repo.fail) throw new lib.SyncError('x', 'http'); files[p] = { sha: 's' + text.length, text }; return { sha: files[p].sha }; } };
    await assert.rejects(app.archiveTime(repo));
    assert.ok(app.catalog.time.a);
    repo.fail = false;
    await app.archiveTime(repo);
    const saved = Object.values(files).flatMap(f => Object.keys(JSON.parse(f.text).time));
    assert.ok(saved.includes('a') && saved.includes('a2') && !saved.includes('gone') && !saved.includes('c'));
    assert.equal(app.catalog.time.a, undefined);
    const cut = app.catalog.prefs.timeArch.purge;
    assert.equal(app.catalog.time['c_' + cut].k, '生活');          // 沒停的那段從界線接下去
    const week = lib.shareWeekKey(lib.localDateStr(new Date(old)));
    assert.equal(app.catalog.share['k_' + week].fz, 1);
    assert.equal(app.catalog.share['k_' + week].min['學業'], 120);
    const merged = lib.mergeStates({ tasks: [], catalog: before }, { tasks: [], catalog: plain(app.catalog) }, {});
    assert.deepEqual(Object.keys(merged.catalog.time).sort(), Object.keys(app.catalog.time).sort());
    assert.equal(await app.archiveTime(repo), 0);                    // 沒有新的就不再寫
});

test('封存檔損毀：不覆寫', async () => {
    await assert.rejects(lib.writeTimeArchive({ pull: async () => ({ sha: 'a', text: '{壞' }), push: async () => assert.fail('不該寫入') }, '2026-12', { a: { s: 1, k: '學業', at: 1 } }), /損毀/);
});

test('計畫快照：任務分類加總、睡眠與用餐、第一件學業', () => {
    const app = makeApp(lib, [task('A', { time: '08:00' }), task('B', { time: '10:00', category: 'recharge', title: '回rp', timeKind: '輸出' }), task('C', { date: '2020-01-01' }), task('n', { estimatedTime: 'non-continuous' })]);
    const p = app.planOfDay(today);
    assert.equal(p.min['學業'], 25); assert.equal(p.min['輸出'], 25); assert.equal(p.min['放鬆'], 10); assert.equal(p.first, 480);
    assert.equal(p.min['睡覺'], 420); assert.ok(p.min['生活'] > 60);
});

test('休息倒數中 App 被關掉：重開後接著倒數，按結束才停；已在別台結束就照計時補記（v8.25.0）', () => {
    for (const live of [true, false]) {
        const app = timedApp([task('A')]);
        app.updateUI = app.renderRewardBar = () => {};
        const s = T0 + 30 * MIN;
        app._setRunning('A'); app.t = s;
        app._track({ k: '放鬆', n: '純休息', r: 1, tired: 1 }, { s });
        lib.localStorage.setItem('todoRewardRun', JSON.stringify({ s, min: 5, title: '純休息', mode: 'spend', taskId: null, tired: 1 }));
        app.wait(20);
        if (!live) app._track({ k: '生活' }, { s: app.t - 10 * MIN });
        app._rewardRecover();
        if (live) {
            assert.equal(app._rewardRun.s, s);
            assert.equal(app.timeNow().r, 1);
            app._rewardDone();
            app.wait(1);
            assert.deepEqual(app.segs(), ['0-30 學業', '30-50 放鬆', '50-51 學業']);
            assert.equal(app.timeNow().k, '學業');
        } else {
            assert.ok(!app._rewardRun);
            assert.deepEqual(app.segs(), ['0-30 學業', '30-40 放鬆', '40-50 生活']);
        }
        const log = Object.values(app.catalog.reward).flatMap(d => d.log || []);
        assert.equal(log.at(-1).e - s, (live ? 20 : 10) * MIN);
        lib.localStorage.removeItem('todoRewardRun');
        app._rewardClear();
    }
});
