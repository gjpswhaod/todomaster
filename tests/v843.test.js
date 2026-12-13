// v8.4.3：時鐘視圖的日曆活動用日曆顏色；其他任務仍用分類顏色
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const base = { title: 'x', date: '2099-01-01', time: '09:00', estimatedTime: '30min', blocks: 1, category: 'career', tags: [], completed: false };

test('時鐘視圖：日曆活動用 gcal.color，不用分類顏色', () => {
    const app = makeApp(lib, []);
    const ev = { ...base, id: 'g', gcal: { calendarId: 'primary', eventId: 'e', color: '#d50000' } };
    assert.equal(app._clockColor(ev), '#d50000');
    assert.notEqual(app._clockColor(ev), app._taskColor(ev));
});

test('時鐘視圖：日曆活動沒有有效顏色 → 退回分類顏色；一般任務用分類顏色', () => {
    const app = makeApp(lib, []);
    const ev = { ...base, id: 'g', gcal: { calendarId: 'primary', eventId: 'e', color: '' } };
    const plain = { ...base, id: 'p' };
    assert.equal(app._clockColor(ev), app._taskColor(ev));
    assert.equal(app._clockColor(plain), app._taskColor(plain));
});
