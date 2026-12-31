// v8.19.4：所有視窗共用同一套外框（標題列、✕、內容、按鈕列），只看 HTML 結構
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'TodoMaster.html'), 'utf8');
const parts = html.split(/(?=<div class="modal(?: s| l| l fix)?" id=")/).slice(1);
const modals = Object.fromEntries(parts.map(p => [p.match(/id="(\w+)"/)[1], p.split('<script')[0]]));
const NO_X = ['rewardModal', 'sleepModal'];   // 不能隨手關掉

test('18 個視窗都用共用外框，寬度只有三種', () => {
    assert.equal(Object.keys(modals).length, 18);
    for (const [id, m] of Object.entries(modals)) {
        assert.equal(m.split('class="modal-header"').length - 1, 1, `${id} 標題列`);
        assert.equal(m.split('class="modal-body').length - 1, 1, `${id} 內容區`);
    }
});

test('右上角一律 ✕；獎勵與睡前沒有', () => {
    for (const [id, m] of Object.entries(modals)) assert.equal(m.includes('modal-x'), !NO_X.includes(id), id);
});

test('編輯任務：先名稱、日期、預計時間、類別，其他都在「更多」，刪除不在儲存旁', () => {
    const m = modals.taskModal, at = s => { const i = m.indexOf(s); assert.ok(i > 0, s); return i; };
    const order = ['id="taskTitle"', 'id="taskDate"', 'id="taskLoose"', 'id="category"', 'id="taskMore"', 'id="taskDescription"', 'id="taskTimeKind"', 'id="taskIntensity"', 'id="actualTime"', 'id="deleteTaskBtn"', 'type="submit"'].map(at);
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test('id 沒有重複', () => {
    const body = html.replace(/<script[\s\S]*?<\/script>/g, ''), ids = [...body.matchAll(/\sid="([^"]+)"/g)].map(x => x[1]);
    assert.deepEqual(ids.filter((x, i) => ids.indexOf(x) !== i), []);
});
