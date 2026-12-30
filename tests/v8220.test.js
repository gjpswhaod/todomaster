// v8.22.0：任務卡片的時間格（一格＝1 block、細格＝10 分鐘內、圓點＝非連續）
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./load-app');

const lib = loadApp();
const t = x => ({ id: 'a', title: 'a', category: 'career', completed: false, blocks: null, ...x });
// F/f＝完整格 實心/空心，T/t＝細格，D/d＝圓點
const draw = (task, subs) => {
    const d = lib.durationCells(task, subs);
    return d && d.cells.map(c => { const k = { full: 'f', thin: 't', dot: 'd' }[c.shape]; return c.done ? k.toUpperCase() : k; }).join('');
};
const sub = (estimatedTime, completed) => ({ id: Math.random().toString(), parentId: 'a', estimatedTime, completed });

test('四種預計時間各有形狀，做完變實心', () => {
    for (const [est, want] of [['10min', 't'], ['30min', 'f'], ['non-continuous', 'ddd']]) {
        assert.equal(draw(t({ estimatedTime: est })), want);
        assert.equal(draw(t({ estimatedTime: est, completed: true })), want.toUpperCase());
    }
    assert.equal(draw(t({ estimatedTime: '30plus', blocks: 3, completedBlocks: 1 })), 'Fff');
    assert.equal(draw(t({ estimatedTime: '30plus', blocks: 3, completedBlocks: 0, completed: true })), 'FFF');
    assert.equal(lib.durationCells(t({ estimatedTime: '30plus', blocks: 3, completedBlocks: 1 })).text, '3 blocks，已完成 1');
});

test('子任務比 block 多：一格一個子任務，做完的排前面；10 分鐘的是細格', () => {
    assert.equal(draw(t({ estimatedTime: '30min' }), [sub('10min', false), sub('10min', true), sub('10min', false)]), 'Ttt');
    assert.equal(draw(t({ estimatedTime: '30plus', blocks: 2, completedBlocks: 1 }), [sub('30min', true), sub('30min', false)]), 'Ff');
});

test('超過 4 格合併成「實心×已完成 空心×剩下」', () => {
    const count = x => (lib.durationHtml(t({ estimatedTime: '30plus', ...x })).match(/×\d+/g) || []).join(' ');
    assert.equal(count({ blocks: 4, completedBlocks: 1 }), '');
    assert.equal(count({ blocks: 6, completedBlocks: 0 }), '×6');
    assert.equal(count({ blocks: 6, completedBlocks: 2 }), '×2 ×4');
    assert.equal(count({ blocks: 6, completed: true }), '×6');
});

test('固定行程、獎勵任務、沒有預計時間的沒有時間格', () => {
    assert.equal(lib.durationHtml(t({ estimatedTime: '30min', gcal: { end: '10:00' } })), '');
    assert.equal(lib.durationHtml(t({ estimatedTime: '10min', groupId: lib.REWARD_GROUP_ID })), '');
    assert.equal(lib.durationHtml(t({})), '');
});
