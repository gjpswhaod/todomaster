// v8.7.0：Obsidian 摘要列出「未來 7 天」（明天起算）的每日排程
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./load-app');

const lib = loadApp();
const TODAY = '2026-12-15';   // 週二
const NOW = new Date(2026, 11, 15, 20, 30).getTime();
const t = (id, extra) => ({ id, title: id, category: 'career', taskType: 'goal', estimatedTime: '30min', completed: false, ...extra });

const state = {
    tasks: [
        t('今天的事', { date: TODAY, time: '10:00' }),
        t('週三晚上', { date: '2026-12-16', time: '19:30', estimatedTime: '30plus', blocks: 2, blockTimes: [30, 30], completedBlocks: 0 }),
        t('週三早上', { date: '2026-12-16', time: '08:02' }),
        t('週三沒時段', { date: '2026-12-16', time: null, estimatedTime: '10min' }),
        t('週三子任務', { date: '2026-12-16', time: '09:00', parentId: '週三晚上' }),
        t('週三獎勵', { date: '2026-12-16', time: '09:30', groupId: lib.REWARD_GROUP_ID }),
        t('週三壓縮', { date: '2026-12-16', time: '10:00', compressed: true }),
        t('中藥考試', { date: '2026-12-18', time: '10:10', estimatedTime: '10min' }),
        t('第七天', { date: '2026-12-22', time: '20:00' }),
        t('第八天', { date: '2026-12-23', time: '20:00' })
    ],
    overdueLossLog: [],
    catalog: {}
};

test('未來 7 天：明天起算 7 天、每天一個小標題（日期＋星期），列預估總分', () => {
    const md = lib.buildDigestMarkdown(state, TODAY, NOW, '');
    assert.match(md, /## 未來 7 天 2026-12-16～2026-12-22（5 項，預估約 140 分）/);
    const sec = md.split('## 未來 7 天')[1].split('\n## ')[0];
    const heads = [...sec.matchAll(/^### (\S+)（(.)）/gm)].map(m => m[1] + m[2]);
    assert.deepEqual(heads, ['2026-12-16三', '2026-12-17四', '2026-12-18五', '2026-12-19六', '2026-12-20日', '2026-12-21一', '2026-12-22二']);
    assert.match(sec, /### 2026-12-16（三）明天：3 項，預估約 100 分/);
    assert.match(sec, /### 2026-12-17（四）：0 項\n- （沒有排程）/);
    assert.match(sec, /### 2026-12-18（五）：1 項，預估約 10 分\n- 10:10 ⬜ 中藥考試/);
    assert.ok(sec.includes('第七天') && !md.includes('第八天'));
    assert.ok(!sec.includes('今天的事'));   // 今天只在「今天」段落
});

test('未來 7 天：依時段排序，沒排時段的放最後；排除子任務、獎勵、已壓縮；顯示分段', () => {
    const md = lib.buildDigestMarkdown(state, TODAY, NOW, '');
    const wed = md.split('### 2026-12-16')[1].split('###')[0];
    const lines = wed.split('\n').filter(l => l.startsWith('- '));
    assert.deepEqual(lines.map(l => l.replace(/（.*$/, '')), ['- 08:02 ⬜ 週三早上', '- 19:30 ⬜ 週三晚上', '- --:-- ⬜ 週三沒時段']);
    assert.match(lines[1], /預估 60 分，0\/2 段/);
    assert.ok(!md.includes('週三子任務') && !md.includes('週三獎勵') && !md.includes('週三壓縮'));
});

test('沒有任何排程時，七天都列出「沒有排程」', () => {
    const md = lib.buildDigestMarkdown({ tasks: [], overdueLossLog: [], catalog: {} }, TODAY, NOW, '');
    assert.match(md, /## 未來 7 天 2026-12-16～2026-12-22（0 項，預估約 0 分）/);
    assert.equal((md.match(/- （沒有排程）/g) || []).length, 7);
});
