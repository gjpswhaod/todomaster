// v8.11.0 門檻設定（壓縮／清除、逾期／超前）、完成任務依實際時間顯示、時刻欄位打數字
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const D = '2099-01-05', NEXT = '2099-01-06';
const plain = x => JSON.parse(JSON.stringify(x));
const at = (h, m = 0, day = 5) => new Date(2099, 0, day, h, m);
const T = (id, time, extra = {}) => ({ id, title: id, date: D, time, estimatedTime: '30min', category: 'career', tags: [], completed: false, ...extra });
const done = (h, m = 0, day = 5, actualTime = 30) => ({ completed: true, completedDate: lib.localDateStr(at(h, m, day)), completedAt: at(h, m, day).toISOString(), actualTime });
const use = (v, stamp = 1) => ({ prefs: { cur: { ...lib.THRESHOLD_DEFAULTS, ...v, at: stamp } } });

test('門檻檢查：清除要比壓縮多、至少 14 天；壞資料用預設', () => {
    assert.deepEqual(plain(lib.THRESHOLD_DEFAULTS), { compressDays: 7, purgeDays: 28, overdue: 6, ahead: 6, keepDays: 3, keepWeeks: 3, recurTimes: 3, cardTint: 15, missedTint: 100 });
    const err = v => lib.thresholdError({ ...lib.THRESHOLD_DEFAULTS, ...v });
    assert.equal(err({}), '');
    assert.equal(err({ overdue: 'day', ahead: 24 }), '');
    for (const v of [{ compressDays: 0 }, { compressDays: 28 }, { purgeDays: 13 }, { purgeDays: 7.5 }, { overdue: 5 }, { ahead: NaN }, { keepDays: 8 }, { keepDays: -1 }, { keepWeeks: 1.5 }, { keepWeeks: NaN }]) assert.notEqual(err(v), '');
    assert.deepEqual(plain(lib.normalizeThresholds({ purgeDays: 3 })), plain(lib.THRESHOLD_DEFAULTS));
});

test('逾期、超前門檻：分開調整與換日', () => {
    const kind = (time, d) => lib.planStatusOf(T('a', time, d)).kind;
    try {
        lib.applyThresholdCatalog(use({ overdue: 2, ahead: 'day' }));
        assert.equal(lib.isTaskOverdue(T('a', '09:00'), at(10, 59)), false);
        assert.equal(lib.isTaskOverdue(T('a', '09:00'), at(11)), true);
        assert.equal(kind('20:00', done(0, 5)), 'ontime');
        assert.equal(kind('20:00', done(23, 55, 4)), 'ahead');
        lib.applyThresholdCatalog(use({ overdue: 'day', ahead: 1 }));
        assert.equal(lib.isTaskOverdue(T('a', '06:00'), at(23, 59)), false);
        assert.equal(lib.isTaskOverdue(T('a', '22:00'), at(0, 0, 6)), true);
        assert.equal(lib.isTaskOverdue(T('a', '23:50'), at(0, 10, 6)), false);   // 預定還沒結束
        assert.equal(kind('20:00', done(18, 59)), 'ahead');
        assert.equal(kind('20:00', done(19)), 'ontime');
    } finally { lib.applyThresholdCatalog(null); }
});

test('清除門檻：合併時用較新的設定，新裝置不會先用預設值清掉資料', () => {
    const ago = n => lib.addDaysToDate(lib.localDateStr(), -n);
    assert.equal(lib.purgeCutoffFor(null), ago(28));
    assert.equal(lib.purgeCutoffFor(null, use({ purgeDays: 60 }, 5)), ago(60));
    assert.equal(lib.purgeCutoffFor(use({ purgeDays: 40 }, 9), use({ purgeDays: 60 }, 5)), ago(40));
});

test('存門檻：寫進 catalog、壓縮與清除照新天數、設定同步帶得走', () => {
    const ago = n => lib.addDaysToDate(lib.localDateStr(), -n);
    const c = (id, n) => ({ ...T(id, null), date: ago(n), completed: true, completedDate: ago(n) });
    const app = makeApp(lib, [c('d3', 3), c('d5', 5), c('d20', 20)]);
    app.settingsChanged = () => {};
    try {
        assert.notEqual(app.saveThresholds({ compressDays: 30, purgeDays: 20, overdue: 6, ahead: 6 }), '');
        assert.equal(app.saveThresholds({ compressDays: 4, purgeDays: 15, overdue: 'day', ahead: 12 }), '');
        assert.deepEqual(plain(app.tasks.map(t => [t.id, !!t.compressed])), [['d3', false], ['d5', true]]);
        lib.localStorage.setItem('todoCatalog', JSON.stringify(app.catalog));
        const s = plain(lib.collectDeviceSettings(lib.localStorage)).prefs;
        assert.deepEqual({ ...s, at: 0 }, { compressDays: 4, purgeDays: 15, overdue: 'day', ahead: 12, keepDays: 3, keepWeeks: 3, recurTimes: 3, cardTint: 15, missedTint: 100, at: 0 });
        assert.deepEqual(plain(lib.mergeDeviceSettings({ prefs: s }, null, {}).merged.prefs), s);
    } finally { lib.localStorage.clear(); lib.applyThresholdCatalog(null); }
});

test('設定同步套用門檻：較舊的不蓋掉本機較新的', async () => {
    const app = makeApp(lib, []);
    try {
        await app._applyDeviceSettings({ prefs: { ...lib.THRESHOLD_DEFAULTS, purgeDays: 90, at: 100 } }, ['prefs']);
        assert.equal(app.catalog.prefs.cur.purgeDays, 90);
        assert.equal(app.catalog.prefs.cur.at, 100);
        await app._applyDeviceSettings({ prefs: { ...lib.THRESHOLD_DEFAULTS, purgeDays: 40, at: 50 } }, ['prefs']);
        assert.equal(app.catalog.prefs.cur.purgeDays, 90);
    } finally { lib.applyThresholdCatalog(null); }
});

test('完成的任務畫在實際時間：完成時刻往回推實際用時，換天、跨午夜都對', () => {
    const span = (t, d = D) => { const s = lib.actualSpanOn(t, d); return s && plain(s); };
    assert.deepEqual(span(T('a', '09:00', done(15, 30, 5, 45))), { start: 885, end: 930 });
    assert.deepEqual(span(T('a', null, { ...done(15, 30), actualTime: null })), { start: 900, end: 930 });
    assert.equal(span(T('a', '09:00', done(15, 30, 6))), null);              // 隔天才做 → 原定那天不畫
    const night = T('n', '23:00', done(0, 20, 6, 60));
    assert.deepEqual([span(night), span(night, NEXT)], [{ start: 1400, end: 1440 }, { start: 0, end: 20 }]);
    assert.equal(span(T('o', '09:00')), undefined);
    assert.equal(span(T('c', '09:00', { ...done(20), course: { name: 'x', end: '09:50' } })), undefined);

    const app = makeApp(lib, [T('late', '09:00', done(15, 30, 6)), T('free', null, done(10)), T('open', '11:00')]);
    const ids = d => plain(app._dayBlocks(d, []).timed.map(x => [x.t.id, x.start]));
    assert.deepEqual(ids(D), [['free', 570], ['open', 660]]);
    assert.deepEqual(ids(NEXT), [['late', 900]]);
});

test('時刻欄位：連續打數字會自動跳格', () => {
    const type = (digits, value = '') => {
        let st = lib.timeFieldState(value), seg = 0, buf = '';
        for (const d of digits) {
            const r = lib.timeFieldType(st, seg, buf, d);
            st = r.st; buf = r.buf;
            if (r.next && seg < 2) { seg++; buf = ''; }
        }
        return lib.timeFieldValue(lib.timeFieldFill(st));
    };
    assert.equal(type('10930'), '09:30');
    assert.equal(type('2930'), '21:30');
    assert.equal(type('11045'), '10:45');
    assert.equal(type('21205'), '12:05');
    assert.equal(type('11200'), '00:00');
    assert.equal(type('20105', '09:59'), '13:05');
    assert.equal(type('11530'), '15:30');      // 時打 15 → 自動下午
    assert.equal(type('23'), '15:00');         // 只打時 → 分補 00
    assert.equal(type('3'), '');
    for (const v of ['00:00', '00:30', '11:59', '12:00', '23:59']) assert.equal(lib.timeFieldValue(lib.timeFieldState(v)), v);
});
