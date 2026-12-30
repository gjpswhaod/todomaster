// v8.4.0：摘要輸出到 Obsidian（buildDigestMarkdown 純函式＋寫出時機）
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const TODAY = '2026-12-13';
const NOW = new Date(2026, 11, 13, 10, 30).getTime();
const t = (id, extra) => ({ id, title: id, category: 'career', taskType: 'goal', estimatedTime: '30min', date: TODAY, completed: false, ...extra });

const state = {
    tasks: [
        t('早安閱讀', { time: '08:00', completed: true, completedDate: TODAY, actualTime: 35, timeBalance: -5 }),
        t('火車', { time: '19:35', estimatedTime: '30plus', blocks: 4, completedBlocks: 1 }),
        t('免疫回想', { time: '18:00' }),
        t('子任務', { parentId: '火車' }),
        t('獎勵', { groupId: lib.REWARD_GROUP_ID }),
        t('明天的事', { date: '2026-12-14', time: '09:00' }),
        t('過期 A', { date: '2026-12-10' }),
        t('過期暫停', { date: '2026-12-09', paused: true }),
        t('不限期', { date: '9999-12-31' }),
        t('昨天完成', { date: '2026-12-12', completed: true, completedDate: '2026-12-12', actualTime: 50, timeBalance: -20 }),
        t('上週完成', { date: '2026-12-08', category: 'life', estimatedTime: '10min', completed: true, completedDate: '2026-12-08', actualTime: 10, timeBalance: 0 }),
        t('太久以前', { date: '2026-12-01', completed: true, completedDate: '2026-12-01', actualTime: 99, timeBalance: -69 }),
        t('含|直線\n換行', { date: '2026-12-14', time: '23:00' })
    ],
    overdueLossLog: [{ date: '2026-12-12', minutes: 30, taskId: 'x', taskTitle: 'x' }, { date: '2026-12-01', minutes: 99 }],
    catalog: { sleep: { d_dev1: { outputs: [{ at: 1, day: '2026-12-12', task: '昨天完成', text: '寫完摘要，下一步：複習' }, { at: 0, day: '2026-11-01', task: '舊', text: '不該出現' }], unlocks: [] } } }
};

test('今天／明天排程依時刻排序，排除子任務與獎勵任務，標示完成與分段進度', () => {
    const md = lib.buildDigestMarkdown(state, TODAY, NOW, 'abcdef1234');
    assert.match(md, /## 今天 2026-12-13（3 項，已完成 1）/);
    const today = md.split('## 今天')[1].split('## 未來')[0];
    assert.ok(today.indexOf('早安閱讀') < today.indexOf('免疫回想') && today.indexOf('免疫回想') < today.indexOf('火車'));
    assert.match(today, /19:35 ⬜ 火車（.*預估 120 分，1\/4 段）/);
    assert.match(today, /08:00 ✅ 早安閱讀/);
    assert.ok(!md.includes('子任務') && !md.includes('- 獎勵'));
    assert.match(md, /### 2026-12-14（一）明天：2 項，預估約 60 分\n- 09:00 ⬜ 明天的事/);   // v8.7.0：明天併入「未來 7 天」
    assert.match(md, /裝置 abcdef12/);
});

test('逾期只列未完成、未暫停、有日期的任務；不限期不算', () => {
    const md = lib.buildDigestMarkdown(state, TODAY, NOW, '');
    const sec = md.split('## 逾期仍未完成')[1].split('##')[0];
    assert.match(sec, /^（1 項）/);
    assert.match(sec, /2026-12-10 過期 A/);
    assert.ok(!sec.includes('過期暫停') && !sec.includes('不限期'));
});

test('昨天計畫 vs 實際、逾期損失；近七天依類別統計，不含更早的紀錄', () => {
    const md = lib.buildDigestMarkdown(state, TODAY, NOW, '');
    assert.match(md, /- 昨天完成：預估 25 分，實際 50 分（估時誤差 -25）/);
    assert.match(md, /- 逾期損失：30 分（1 項）/);
    assert.match(md, /## 過去七天 2026-12-06～2026-12-12：完成 2 項/);
    assert.match(md, /\| 💼 事業 \| 1 \| 25 \| 50 \|/);
    assert.match(md, /\| 🏠 生活必須 \| 1 \| 10 \| 10 \|/);
    assert.match(md, /\*\*超時最多\*\*\n- 2026-12-12 昨天完成：-25 分/);
    assert.ok(!md.includes('太久以前'));
    assert.match(md, /\*\*逾期損失\*\*：30 分（1 筆）/);
    assert.match(md, /## 今天已完成：計畫 vs 實際（1 項）\n- 早安閱讀：預估 25 分，實際 35 分（估時誤差 -10）/);
});

test('產出紀錄只取近七天；標題換行收成一行', () => {
    const md = lib.buildDigestMarkdown(state, TODAY, NOW, '');
    assert.match(md, /- 2026-12-12 昨天完成：寫完摘要，下一步：複習/);
    assert.ok(!md.includes('不該出現'));
    assert.ok(md.includes('含|直線 換行'));
});

test('空資料也產得出完整骨架', () => {
    const md = lib.buildDigestMarkdown({ tasks: [], overdueLossLog: [], catalog: {} }, TODAY, NOW, '');
    assert.match(md, /今天沒有排程/);
    assert.match(md, /明天：0 項\n- （沒有排程）/);
    assert.match(md, /完成 0 項/);
    assert.ok(md.endsWith('\n'));
});

test('寫出時機：未設定不寫；換日一定寫；同一天內容沒變不寫、變了也要隔 20 分鐘；手動一律寫', () => {
    const app = makeApp(lib, []);
    const base = { enabled: true, url: 'https://script.google.com/macros/s/x/exec', key: 'k', lastSent: NOW, lastDay: TODAY, lastSig: 'S1' };
    assert.equal(app._digestDue({ ...base, enabled: false }, TODAY, 'S2', NOW + 3600000, false), false);
    assert.equal(app._digestDue({ ...base, url: '' }, TODAY, 'S2', NOW, true), false);
    assert.equal(app._digestDue({ ...base, lastDay: '2026-12-12' }, TODAY, 'S1', NOW, false), true);
    assert.equal(app._digestDue(base, TODAY, 'S1', NOW + 3600000, false), false);
    assert.equal(app._digestDue(base, TODAY, 'S2', NOW + lib.DIGEST_MIN_GAP_MS - 1, false), false);
    assert.equal(app._digestDue(base, TODAY, 'S2', NOW + lib.DIGEST_MIN_GAP_MS, false), true);
    assert.equal(app._digestDue(base, TODAY, 'S1', NOW, true), true);
});

test('未設定時 digestSend 什麼都不做；設定只存在本機，不進同步資料', async () => {
    const app = makeApp(lib, []);
    lib.localStorage.removeItem('todoDigestConfig');
    assert.equal(await app.digestSend(), null);
    app.digestSaveConfig({ url: 'https://script.google.com/macros/s/x/exec', key: 'secret', enabled: false });
    assert.equal(await app.digestSend({ force: true }), null);
    assert.ok(!JSON.stringify(app._exportState()).includes('secret'));
});

test('Apps Script 範本：檢查金鑰、寫到 Obsidian/B-Multimedia/TodoMaster_Sync/TDM-摘要.md、不含任何金鑰值', () => {
    const src = lib.DIGEST_APPS_SCRIPT;
    assert.match(src, /prop\('DIGEST_KEY'\)/);
    assert.match(src, /getScriptProperties\(\)\.getProperty\(name\)/);
    assert.match(src, /\['Obsidian', 'B-Multimedia', 'TodoMaster_Sync'\]/);
    assert.match(src, /TDM-摘要\.md/);
    assert.match(src, /function doPost\(e\)/);
    assert.doesNotThrow(() => new Function(src.replace(/^(const|let) /gm, 'var ')));
});

// v8.4.1：只有讀到 { ok: true } 才算成功；讀不到回應（no-cors）要提示，不能顯示成功
const cfgOn = () => ({ url: 'https://script.google.com/macros/s/x/exec', key: 'k', enabled: true });
const appWith = fetchImpl => {
    const app = makeApp(lib, []);
    app.renderDigestStatus = () => {};
    app._digestFetch = fetchImpl;
    lib.localStorage.removeItem('todoDigestConfig');
    app.digestSaveConfig(cfgOn());
    return app;
};

test('v8.4.1 讀到 ok:true 才算寫入成功', async () => {
    const calls = [];
    const app = appWith(async (url, opts) => { calls.push(opts.mode || 'cors'); return { status: 200, json: async () => ({ ok: true }) }; });
    assert.equal(await app.digestSend({ force: true }), true);
    assert.deepEqual(calls, ['cors']);
    const c = app.digestConfig();
    assert.equal(c.lastError, '');
    assert.ok(c.lastSent > 0);
});

test('v8.4.1 讀不到回應改送 no-cors 時，丟出提示而不是成功', async () => {
    const calls = [];
    const app = appWith(async (url, opts) => {
        calls.push(opts.mode || 'cors');
        if (!opts.mode) throw new TypeError('Failed to fetch');
        return { status: 0, type: 'opaque' };
    });
    await assert.rejects(app.digestSend({ force: true }), /讀不到 Apps Script 的回應/);
    assert.deepEqual(calls, ['cors', 'no-cors']);
    assert.match(app.digestConfig().lastError, /myFunction/);
});

test('v8.4.1 回應不是 JSON（例如 Apps Script 錯誤頁）或回 ok:false 都算失敗', async () => {
    const html = appWith(async () => ({ status: 200, json: async () => { throw new SyntaxError('html'); } }));
    await assert.rejects(html.digestSend({ force: true }), /讀不到 Apps Script 的回應/);
    assert.equal(html.digestConfig().lastSent, 0);
    const bad = appWith(async () => ({ status: 200, json: async () => ({ ok: false, error: '金鑰不符' }) }));
    await assert.rejects(bad.digestSend({ force: true }), /金鑰不符/);
});
