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

test('v8.9.7 子任務可批次選取，只改預計時間（10／30 分鐘），其他欄位略過', () => {
    const { makeApp } = require('./load-app');
    const base = { title: 't', description: '', date: '', time: null, estimatedTime: '30min', category: 'career', taskType: 'goal', tags: [], recurring: null, completed: false };
    const app = makeApp(lib, [
        { ...base, id: 'p' },
        { ...base, id: 's1', parentId: 'p' },
        { ...base, id: 's2', parentId: 'p', estimatedTime: '10min' }
    ]);
    app.updateGroupTaskDates = () => {};
    assert.equal(app.isBatchSelectable(app.getTaskById('s1')), true);
    const r = app.applyBatchEdit(['p', 's1', 's2'], { estimatedTime: '10min', category: 'life', date: '2099-01-01', dateMode: 'scheduled' });
    assert.deepEqual(plain(r), { changed: 3, skipped: 0 });
    assert.equal(app.getTaskById('s1').estimatedTime, '10min');
    assert.equal(app.getTaskById('s1').category, 'career');
    assert.equal(app.getTaskById('s1').date, '');
    assert.equal(app.getTaskById('p').category, 'life');
    const r2 = app.applyBatchEdit(['s1'], { estimatedTime: '30plus', blocks: 3 });
    assert.deepEqual(plain(r2), { changed: 0, skipped: 1 });
    assert.equal(app.getTaskById('s1').estimatedTime, '10min');
});
