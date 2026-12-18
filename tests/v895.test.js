// v8.9.5 編輯視窗「轉換為子任務」：備註一行一個子任務，清空備註
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./load-app');

const lib = loadApp();
const plain = x => JSON.parse(JSON.stringify(x));

test('一行一個子任務：去掉空行與清單符號', () => {
    const t = '讀第一章\n\n- 做筆記\n* 背單字\n1. 寫考古題\n2) 對答案\n- [ ] 複習\n[x] 整理\n  • 休息  \r\n';
    assert.deepEqual(plain(lib.notesToSubtaskTitles(t)), ['讀第一章', '做筆記', '背單字', '寫考古題', '對答案', '複習', '整理', '休息']);
});

test('空備註沒有子任務；超過 200 字截斷；數字開頭但不是清單的保留', () => {
    assert.deepEqual(plain(lib.notesToSubtaskTitles('')), []);
    assert.deepEqual(plain(lib.notesToSubtaskTitles(null)), []);
    assert.equal(lib.notesToSubtaskTitles('a'.repeat(300))[0].length, 200);
    assert.deepEqual(plain(lib.notesToSubtaskTitles('2025 年報告')), ['2025 年報告']);
});

test('v8.9.6 子任務預計時間＝總時長÷行數，取 10／30 較接近的', () => {
    assert.equal(lib.subtaskEstimateFor(120, 4), '30min');   // 30
    assert.equal(lib.subtaskEstimateFor(120, 10), '10min');  // 12
    assert.equal(lib.subtaskEstimateFor(30, 3), '10min');    // 10
    assert.equal(lib.subtaskEstimateFor(60, 3), '30min');    // 20 → 30
    assert.equal(lib.subtaskEstimateFor(90, 5), '10min');    // 18
    assert.equal(lib.subtaskEstimateFor(10, 1), '10min');
    assert.equal(lib.subtaskEstimateFor(0, 3), '30min');     // 非連續：沒有總時長
});
