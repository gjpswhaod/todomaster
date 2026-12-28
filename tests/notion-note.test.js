// 上課心得寫入 Notion：Apps Script 範本（用假的 Notion 執行）與 TDM 端的待送清單
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');
const lib = loadApp();
const plain = v => JSON.parse(JSON.stringify(v));

const PAGE = '3d4039ec79ff81999e58ecd35ac88e39';
const URL_ = `https://app.notion.com/p/${PAGE}`;
const txt = (s, ann = {}) => ({ type: 'text', text: { content: s, link: null }, annotations: { bold: false, ...ann }, plain_text: s, href: null });
const cell = s => (s ? [txt(s)] : []);
const row = (id, ...cells) => ({ id, type: 'table_row', table_row: { cells: cells.map(c => (Array.isArray(c) ? c : cell(c))) } });
const HEAD = ['週次', '日期', '主題', '上課心得', '備註（放假、教師、地點變更等）'];

// 假 Notion：blocks[id] = 子區塊；一次最多回 pageSize 個，測得到分頁
function fakeScript({ tables, token = 'ntn_SECRET', pageSize = 100, script = {} } = {}) {
    const kids = { [PAGE]: [{ id: 'h', type: 'heading_2' }, ...tables.map((_, i) => ({ id: `t${i}`, type: 'table' }))] };
    tables.forEach((rows, i) => { kids[`t${i}`] = rows; });
    const calls = [], drive = [], sleeps = [];
    const replies = script.replies || [];   // 先回這些 [code, headers]，用來模擬 429／500
    const res = (code, body, headers = {}) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(body), getHeaders: () => headers });
    const UrlFetchApp = { fetch(url, opt) {
        const path = url.replace('https://api.notion.com/v1', '');
        calls.push([opt.method, path, opt.payload ? JSON.parse(opt.payload) : null]);
        assert.equal(opt.headers.Authorization, `Bearer ${token}`);
        if (replies.length) { const [c, h] = replies.shift(); if (c === 'throw') throw new Error('DNS'); return res(c, {}, h); }
        if (path === '/users/me') return res(200, {});
        if (path === '/search') return res(200, { results: [{ id: PAGE }] });
        let m = path.match(/^\/blocks\/([^/?]+)\/children\?page_size=100(?:&start_cursor=(\d+))?$/);
        if (m) {
            if (!kids[m[1]]) return res(404, {});
            const from = Number(m[2] || 0), all = kids[m[1]];
            return res(200, { results: all.slice(from, from + pageSize), has_more: from + pageSize < all.length, next_cursor: String(from + pageSize) });
        }
        m = path.match(/^\/blocks\/([^/?]+)$/);
        const block = Object.values(kids).flat().find(b => b.id === m[1]);
        if (opt.method === 'patch') {
            const cells = JSON.parse(opt.payload).table_row.cells;
            assert.equal(cells.length, block.table_row.cells.length);
            for (const c of cells) for (const x of c) if (x.type === 'text') assert.ok(x.text.content.length <= 2000);
            block.table_row.cells = cells.map(c => c.map(x => ({ ...x, plain_text: x.type === 'text' ? x.text.content : x.plain_text })));
        }
        return res(200, plain(block));
    } };
    const folder = { getFoldersByName: () => ({ hasNext: () => true, next: () => folder }), getFilesByName: () => ({ hasNext: () => true, next: () => ({ setContent: s => drive.push(s) }) }) };
    const logs = [];
    const env = {
        UrlFetchApp, DriveApp: { getRootFolder: () => folder }, MimeType: {},
        PropertiesService: { getScriptProperties: () => ({ getProperty: k => ({ DIGEST_KEY: 'k', NOTION_TOKEN: token })[k] || null }) },
        LockService: { getScriptLock: () => ({ tryLock: () => !script.locked, releaseLock() {} }) },
        Utilities: { sleep: ms => sleeps.push(ms) }, console: { log: s => logs.push(s) },
        ContentService: { MimeType: {}, createTextOutput: s => ({ setMimeType: () => s }) }
    };
    const f = new Function(...Object.keys(env), `${lib.DIGEST_APPS_SCRIPT}\nreturn { doPost, setupCheck };`)(...Object.values(env));
    const raw = body => f.doPost({ postData: { contents: JSON.stringify(body) } });
    return { calls, drive, sleeps, logs, kids, raw, setupCheck: f.setupCheck,
        post: body => JSON.parse(raw({ key: 'k', ...body })),
        note: (date, text) => JSON.parse(raw({ key: 'k', action: 'courseNote', pageUrl: URL_, date, text })) };
}
const basic = () => [row('r0', ...HEAD), row('r1', '16', '2026-12-21', [txt('Glycolysis', { bold: true })], '', '授課：甲\n第二行'), row('r2', '16', '2026-12-23', '', '已經寫過', '')];
const patches = s => s.calls.filter(c => c[0] === 'patch');

test('空白格：寫入，同列其他格的文字、粗體、換行原樣送回', () => {
    const s = fakeScript({ tables: [basic()] });
    assert.deepEqual(s.note('2026-12-21', '第一行\n第二行'), { ok: true, status: 'written' });
    const [, path, body] = patches(s)[0];
    assert.equal(path, '/blocks/r1');
    const cells = body.table_row.cells;
    assert.equal(cells[2][0].text.content, 'Glycolysis');
    assert.equal(cells[2][0].annotations.bold, true);
    assert.equal(cells[4][0].text.content, '授課：甲\n第二行');
    assert.equal(cells[3][0].text.content, '第一行\n第二行');
    // 重送同一則＝same，不會再寫
    assert.deepEqual(s.note('2026-12-21', '第一行\n第二行 '), { ok: true, status: 'same' });
    assert.equal(patches(s).length, 1);
});

test('已有其他文字：conflict，不寫入，也不回傳頁面內容', () => {
    const s = fakeScript({ tables: [basic()] });
    const r = s.note('2026-12-23', '新的心得');
    assert.equal(r.code, 'conflict');
    assert.ok(!JSON.stringify(r).includes('已經寫過'));
    assert.equal(patches(s).length, 0);
});

test('欄位多一欄、日期帶星期、表格分頁、頁面上有別的表格', () => {
    const rows = [row('r0', '週次', '日期', '主題', '對應章節(CH)', '上課心得', '備註'),
        row('r1', '1', '2026-12-18', '', '', '', ''), row('r2', '2', '2026-12-19(六)', '展覽', 'CH1', '', '')];
    const s = fakeScript({ tables: [[row('x0', '日期', '分數')], rows], pageSize: 2 });
    assert.equal(s.note('2026-12-19', '好').status, 'written');
    assert.equal(s.kids.t1[2].table_row.cells[4][0].plain_text, '好');
    assert.equal(s.kids.t1[2].table_row.cells[3][0].plain_text, 'CH1');
});

test('找不到表格、日期不存在、日期重複、兩張表格：不寫入', () => {
    const dup = basic(); dup.push(row('r3', '', '2026/12/21', '', '', ''));
    for (const [tables, date, code] of [[[[row('x0', '日期', '分數')]], '2026-12-21', 'no_table'], [[basic()], '2026-12-25', 'no_row'],
        [[dup], '2026-12-21', 'many_rows'], [[basic(), basic()], '2026-12-21', 'many_tables']]) {
        const s = fakeScript({ tables });
        const r = s.note(date, '好');
        assert.equal(r.code, code);
        assert.equal(r.retry, false);
        assert.equal(patches(s).length, 0);
    }
});

test('超過 2000 字切段，不切斷表情符號；同列有無法保留的內容就停止', () => {
    const s = fakeScript({ tables: [basic()] });
    const long = 'a'.repeat(1999) + '😀' + '字'.repeat(2500);
    assert.equal(s.note('2026-12-21', long).status, 'written');
    const items = patches(s)[0][2].table_row.cells[3];
    assert.equal(items.map(x => x.text.content).join(''), long);
    assert.equal(items[0].text.content.length, 1999);

    const rows = basic();
    rows[1].table_row.cells[4] = [{ type: 'mention', mention: { type: 'link_preview', link_preview: { url: 'x' } }, plain_text: 'x' }];
    const u = fakeScript({ tables: [rows] });
    assert.equal(u.note('2026-12-21', '好').code, 'unsupported');
    assert.equal(patches(u).length, 0);
});

test('429 依 Retry-After 等待後重試；一直忙、5xx、連不上＝可重試；404、401＝停止', () => {
    const run = replies => { const s = fakeScript({ tables: [basic()], script: { replies } }); return [s.note('2026-12-21', '好'), s]; };
    const [a, s] = run([[429, { 'Retry-After': '3' }]]);
    assert.equal(a.status, 'written');
    assert.deepEqual(s.sleeps, [3000]);
    for (const reps of [[[429], [429], [429]], [[503]], [['throw']], [[429, { 'Retry-After': '60' }]]]) assert.equal(run(reps)[0].retry, true);
    assert.deepEqual([run([[404]])[0].code, run([[401]])[0].code, run([[403]])[0].code], ['not_shared', 'bad_token', 'forbidden']);
    const locked = fakeScript({ tables: [basic()], script: { locked: true } });
    assert.equal(locked.note('2026-12-21', '好').retry, true);
});

test('金鑰、ping、舊版摘要請求、只讀檢查；回應不含 NOTION_TOKEN', () => {
    const s = fakeScript({ tables: [basic()] });
    assert.equal(JSON.parse(s.raw({ key: 'wrong', action: 'courseNote' })).ok, false);
    assert.deepEqual(s.post({ action: 'ping' }), { ok: true, notion: true });
    assert.equal(s.post({ markdown: '# 摘要' }).ok, true);
    assert.deepEqual(s.drive, ['# 摘要']);
    assert.deepEqual(s.post({ action: 'courseCheck', pageUrl: URL_, date: '2026-12-21' }), { ok: true, status: 'found' });
    assert.equal(patches(s).length, 0);
    assert.equal(s.post({ action: 'x' }).ok, false);
    const none = fakeScript({ tables: [basic()], token: '' });
    assert.deepEqual(none.post({ action: 'ping' }), { ok: true, notion: false });
    assert.equal(none.note('2026-12-21', '好').code, 'no_token');
    assert.equal(none.post({ markdown: 'm' }).ok, true);
    s.setupCheck();
    assert.equal(s.logs.filter(l => l.startsWith('✅')).length, 4 - 1);
    assert.equal(patches(s).length, 0);
    assert.ok(![...s.logs].join('').includes('ntn_'));
});

// ===== TDM 端 =====
const flushAll = () => new Promise(r => setTimeout(r, 5));
function noteApp(replyFn) {
    const ls = lib.localStorage;
    ls.removeItem(lib.NOTION_QUEUE_KEY);
    const t = { id: 'c1', title: '📚 生物化學（一）', date: '2026-12-21', time: '09:10', estimatedTime: '30min', completed: false, course: { name: '生物化學（一）', url: URL_, end: '11:00' } };
    const app = makeApp(lib, [t]);
    const sent = [], outputs = [];
    app.logSleepOutput = (c, text) => outputs.push(text);
    app.grantBlockReward = () => {};
    app.renderNotionStatus = () => {};
    app._digestFetch = async (_u, opt) => { sent.push(JSON.parse(opt.body)); assert.notEqual(opt.mode, 'no-cors'); return { json: async () => replyFn(sent.at(-1)) }; };
    app.digestSaveConfig({ url: 'https://script.google.com/macros/s/x/exec', key: 'k', enabled: true });
    app._notionSaveConfig({ off: false, url: 'https://script.google.com/macros/s/x/exec', ok: true, at: Date.now() });
    return { app, t, sent, outputs };
}

test('TDM：寫入成功才從待送清單移除；任務與今日產出照常；不開分頁', async () => {
    const { app, t, sent, outputs } = noteApp(() => ({ ok: true, status: 'written' }));
    const prev = lib.window.open; let opened = 0;
    lib.window.open = () => { opened++; return {}; };
    try { app.completeFixedTask('c1', '心得', '', true); } finally { lib.window.open = prev; }
    assert.equal(t.completed, true);
    assert.deepEqual(outputs, ['心得']);
    assert.equal(app._notionQueue().length, 1);
    await flushAll();
    assert.deepEqual(sent, [{ key: 'k', action: 'courseNote', pageUrl: URL_, date: '2026-12-21', text: '心得' }]);
    assert.equal(app._notionQueue().length, 0);
    assert.equal(opened, 0);
    assert.match(app.notifications.at(-1), /已寫入 Notion/);
    assert.ok(!JSON.stringify(app._exportState()).includes('todoNotion'));
});

test('TDM：留白不送；連不上會等待重試，間隔加倍，到上限才停', async () => {
    const { app, sent } = noteApp(() => { throw new TypeError('Failed to fetch'); });
    app.completeFixedTask('c1', '', '', true);
    await flushAll();
    assert.equal(sent.length, 0);
    app.notionEnqueue(app.tasks[0], '心得');
    await flushAll();
    let q = app._notionQueue();
    assert.deepEqual([q[0].state, q[0].tries], ['wait', 1]);
    assert.ok(q[0].next > Date.now());
    await app.notionFlush();
    assert.equal(sent.length, 1);   // 還沒到時間不重送
    for (let i = 0; i < 20; i++) { q = app._notionQueue(); q[0].next = 0; app._notionSaveQueue(q); await app.notionFlush(); }
    q = app._notionQueue();
    assert.deepEqual([q[0].state, q[0].tries, sent.length], ['fail', lib.NOTION_MAX_TRIES, lib.NOTION_MAX_TRIES]);
    assert.deepEqual([1, 2, 3, 20].map(lib.notionRetryDelay), [30000, 60000, 120000, 3600000]);
});

test('TDM：衝突立刻停止並保留文字；金鑰被拿掉就回到手動流程；取消完成會清掉待送', async () => {
    const a = noteApp(() => ({ ok: false, code: 'conflict', error: '這一格已經有其他文字', retry: false }));
    a.app.notionEnqueue(a.t, '心得');
    await flushAll();
    assert.deepEqual(plain(a.app._notionQueue()).map(x => [x.state, x.text]), [['fail', '心得']]);
    a.app.updateTask('c1', { completed: false });
    assert.equal(a.app._notionQueue().length, 0);

    const b = noteApp(() => ({ ok: false, code: 'no_token', error: '還沒設定 NOTION_TOKEN' }));
    assert.equal(b.app.notionReady(), true);
    b.app.notionEnqueue(b.t, '心得');
    await flushAll();
    assert.equal(b.app.notionReady(), false);
});

test('TDM：ping 認得舊版 Apps Script；換網址或停用就不直接寫', async () => {
    const { app } = noteApp(p => (p.action === 'ping' ? { ok: false, error: '內容格式不對' } : null));
    await app.notionPing(true);
    assert.equal(app.notionReady(), false);
    await assert.rejects(app.notionTest(), /舊版/);
    const b = noteApp(p => (p.action === 'ping' ? { ok: true, notion: true } : { ok: true, status: 'found' })).app;
    assert.match(await b.notionTest(), /2026-12-21 那一列/);
    assert.equal(b.notionReady(), true);
    b._notionSaveConfig({ ...b.notionConfig(), off: true });
    assert.equal(b.notionReady(), false);
    b._notionSaveConfig({ ...b.notionConfig(), off: false });
    b.digestSaveConfig({ ...b.digestConfig(), url: 'https://script.google.com/macros/s/y/exec' });
    assert.equal(b.notionReady(), false);
});
