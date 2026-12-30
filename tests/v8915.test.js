// v8.9.15 10 分鐘任務必填產出、還要補 n 次在延到今天後仍算得出來、整天活動不顯示卡片
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const today = lib.localDateStr();
const day = n => lib.addDaysToDate(today, n);
const T = (id, extra = {}) => ({ id, title: id, description: '', date: today, time: null, estimatedTime: '30min', blocks: null, category: 'career', tags: [], recurring: null, completed: false, ...extra });
const rec = extra => ({ enabled: true, interval: 1, mode: 'fixed', ...extra });

test('必填產出：只有 block；10 分鐘任務（v8.20.0 起選填）、非連續、日曆活動、獎勵任務不用', () => {
    assert.equal(lib.needsOutput(T('a')), true);
    assert.equal(lib.needsOutput(T('a', { estimatedTime: '10min' })), false);
    assert.equal(lib.needsOutput(T('a', { estimatedTime: 'non-continuous' })), false);
    assert.equal(lib.needsOutput(T('a', { estimatedTime: '10min', gcal: { id: 'x' } })), false);
    assert.equal(lib.needsOutput(T('a', { estimatedTime: '10min', groupId: lib.REWARD_GROUP_ID })), false);
});

test('落後的每天任務在表單延到今天：沿用原基準日，仍顯示還要補 2 次', () => {
    const t = T('r', { date: day(-2), recurring: rec({ anchorDate: day(-2) }) });
    const anchorDate = lib.rebaseAnchor(t, today, t.recurring);
    assert.equal(anchorDate, day(-2));
    assert.equal(lib.makeupCount({ ...t, date: today, recurring: rec({ anchorDate }) }, today), 2);
    // 還沒落後的任務改日期＝改排程
    const f = T('f', { date: day(1), recurring: rec({ anchorDate: day(1) }) });
    assert.equal(lib.rebaseAnchor(f, day(3), f.recurring), day(3));
});

test('沒有基準日的舊迴圈任務：重新安排到今天時補記原日期', () => {
    const app = makeApp(lib, [T('old', { date: day(-2), recurring: rec() })]);
    app.updateTask('old', { date: today });
    assert.equal(app.getTaskById('old').recurring.anchorDate, day(-2));
    assert.equal(app.makeupCountOf(app.getTaskById('old')), 2);
});

test('整天活動不進卡片清單；有時刻的活動照常', () => {
    const allDay = T('連假', { gcal: { id: 'a' }, estimatedTime: 'non-continuous' });
    const timed = T('開會', { gcal: { id: 'b' }, time: '10:00' });
    assert.equal(lib.isAllDayEvent(allDay), true);
    const app = makeApp(lib, [allDay, timed, T('讀書')]);
    Object.assign(app, { currentFilter: 'all', searchQuery: '', showCompleted: true, sortMode: 'time' });
    assert.deepEqual(app.getFilteredTasks().map(t => t.id).sort(), ['讀書', '開會'].sort());
});
