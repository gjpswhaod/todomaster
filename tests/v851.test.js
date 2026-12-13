// v8.5.1：「🔄 立即同步」一次完成日曆、設定、雲端資料、Obsidian 摘要；日曆卡片整塊用日曆顏色
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();

function stubApp({ cloud = true, gcal = true, digest = true, settings = true, fail = {} } = {}) {
    const app = makeApp(lib, []);
    const order = [], notes = [];
    app.gcalConfig = () => ({ enabled: gcal, clientId: gcal ? 'x.apps.googleusercontent.com' : '' });
    app.digestConfig = () => ({ enabled: digest, url: digest ? 'https://script.google.com/x' : '' });
    app.settingsSyncMeta = () => ({ enabled: settings });
    app.gcalSync = async ({ interactive }) => { order.push('gcal:' + interactive); if (fail.gcal) throw new Error('授權失敗'); return { added: 1, updated: 0, removed: 0 }; };
    app.settingsSync = async ({ interactive }) => { order.push('settings:' + interactive); return { applied: [], pushed: false, failed: [] }; };
    app.digestSend = async ({ force }) => { order.push('digest:' + force); if (fail.digest) throw new Error('寫入失敗'); return true; };
    app.cloud = cloud ? { configured: true, state: 'idle', lastApplied: 0, message: '', async syncNow(reason) { order.push('cloud:' + reason); if (fail.cloud) { this.state = 'error'; this.message = 'Token 無效'; } } } : { configured: false };
    app.showNotification = m => notes.push(m);
    let hub = 0;
    app.openKeysModal = () => { hub++; };
    return { app, order, notes, hub: () => hub };
}

test('立即同步：依序做日曆 → 設定 → 雲端資料 → Obsidian 摘要（強制寫入）', async () => {
    const { app, order, notes } = stubApp();
    const r = await app.syncEverything();
    assert.deepEqual([...order], ['gcal:true', 'settings:false', 'cloud:manual', 'digest:true']);
    assert.equal(r.errs.length, 0);
    assert.match(notes[0], /^✅ 已同步：日曆（新增 1、更新 0、移除 0）、設定、雲端資料、Obsidian 摘要$/);
});

test('立即同步：沒開的項目跳過；沒有日曆時設定同步可以自己要授權', async () => {
    const { app, order } = stubApp({ gcal: false, digest: false });
    await app.syncEverything();
    assert.deepEqual([...order], ['settings:true', 'cloud:manual']);
});

test('立即同步：一項失敗不影響其他項，提示列出失敗與已完成的', async () => {
    const { app, order, notes } = stubApp({ fail: { gcal: true, cloud: true } });
    const r = await app.syncEverything();
    assert.deepEqual([...order], ['gcal:true', 'settings:false', 'cloud:manual', 'digest:true']);
    assert.equal(r.errs.length, 2);
    assert.match(notes[0], /^⚠️ 日曆：授權失敗；雲端資料：Token 無效（已完成：設定、Obsidian 摘要）$/);
});

test('立即同步：什麼都沒設定 → 打開「變更金鑰」視窗', async () => {
    const s = stubApp({ cloud: false, gcal: false, digest: false, settings: false });
    assert.equal(await s.app.syncEverything(), null);
    assert.equal(s.hub(), 1);
    assert.equal(s.order.length, 0);
});

test('gcalCardColors：有效顏色才回傳；淺色底用深色字、深色底用淺色字', () => {
    assert.equal(lib.gcalCardColors(''), null);
    assert.equal(lib.gcalCardColors('red'), null);
    assert.equal(lib.gcalCardColors(undefined), null);
    assert.equal(lib.gcalCardColors('#D50000').color, '#d50000');
    assert.equal(lib.gcalCardColors('#d50000').light, false);   // 番茄紅
    assert.equal(lib.gcalCardColors('#3f51b5').light, false);   // 藍莓
    assert.equal(lib.gcalCardColors('#f6bf26').light, true);    // 香蕉黃
    assert.equal(lib.gcalCardColors('#ffffff').light, true);
});
