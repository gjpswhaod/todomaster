// v8.5.0：設定同步（Google 帳號 → 雲端硬碟 appDataFolder）
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const eq = (a, b) => assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));   // vm 沙箱的物件原型不同，先轉成一般物件再比
const ls = lib.localStorage;
const CID = '123-abc.apps.googleusercontent.com';
const GH = { owner: 'me', repo: 'todo-data', token: 'github_pat_TESTONLY_1234567890' };

function seedDevice() {
    ls.clear();
    ls.setItem(lib.SYNC_CFG_KEY, JSON.stringify(GH));
    ls.setItem(lib.AI_KEY_STORAGE, 'AIzaTESTONLY_abcdefghijklmnop');
    ls.setItem('todoGcalConfig', JSON.stringify({ clientId: CID, calendars: 'primary, work', category: 'career', pastDays: 7, futureDays: 30, lastSync: 123, enabled: true }));
    ls.setItem(lib.DIGEST_CFG_KEY, JSON.stringify({ url: 'https://script.google.com/macros/s/X/exec', key: 'k', enabled: true, lastSent: 5, lastDay: 'd' }));
}

test('collectDeviceSettings：四項設定都讀到，不帶裝置自己的狀態（上次同步時間等）', () => {
    seedDevice();
    const s = lib.collectDeviceSettings(ls);
    eq(JSON.parse(JSON.stringify(s.sync)), GH);
    assert.equal(s.ai.key, 'AIzaTESTONLY_abcdefghijklmnop');
    eq(JSON.parse(JSON.stringify(s.gcal)), { clientId: CID, calendars: 'primary, work', category: 'career', pastDays: 7, futureDays: 30 });
    eq(JSON.parse(JSON.stringify(s.digest)), { url: 'https://script.google.com/macros/s/X/exec', key: 'k' });
});

test('collectDeviceSettings：沒設定、停用、測試用 apiBase 都不帶', () => {
    ls.clear();
    eq(JSON.parse(JSON.stringify(lib.collectDeviceSettings(ls))), { sync: null, ai: null, gcal: null, digest: null, prefs: null });
    ls.setItem(lib.SYNC_CFG_KEY, JSON.stringify({ ...GH, apiBase: 'http://x' }));
    ls.setItem('todoGcalConfig', JSON.stringify({ clientId: CID, enabled: false }));
    ls.setItem(lib.DIGEST_CFG_KEY, JSON.stringify({ url: 'u', key: 'k', enabled: false }));
    const s = lib.collectDeviceSettings(ls);
    assert.equal(s.sync, null); assert.equal(s.gcal, null); assert.equal(s.digest, null);
});

test('mergeDeviceSettings：第一次同步以雲端為準；雲端沒有的項目上傳本機的', () => {
    const local = { sync: null, ai: { key: 'L' }, gcal: { clientId: CID, calendars: 'primary' }, digest: { url: 'u', key: 'k' } };
    const remote = { sync: GH, ai: { key: 'R' }, gcal: { clientId: CID, calendars: 'work' }, digest: null };
    const r = lib.mergeDeviceSettings(local, remote, {});
    assert.equal(r.merged.ai.key, 'R');
    assert.equal(r.merged.gcal.calendars, 'work');
    eq(r.merged.sync, GH);
    assert.equal(r.merged.digest.url, 'u');
    eq([...r.apply].sort(), ['ai', 'gcal', 'sync']);
    assert.equal(r.push, true);
});

test('mergeDeviceSettings：只有一邊改過就用改過的那邊；兩邊都改用這台；null 不會蓋掉另一邊', () => {
    const base = { ai: '{"key":"old"}', sync: '', gcal: '', digest: '' };
    // 只有本機改
    let r = lib.mergeDeviceSettings({ ai: { key: 'new' } }, { ai: { key: 'old' } }, base);
    assert.equal(r.merged.ai.key, 'new'); assert.equal(r.push, true); eq(r.apply, []);
    // 只有雲端改
    r = lib.mergeDeviceSettings({ ai: { key: 'old' } }, { ai: { key: 'cloud' } }, base);
    assert.equal(r.merged.ai.key, 'cloud'); assert.equal(r.push, false); eq(r.apply, ['ai']);
    // 兩邊都改
    r = lib.mergeDeviceSettings({ ai: { key: 'mine' } }, { ai: { key: 'cloud' } }, base);
    assert.equal(r.merged.ai.key, 'mine'); assert.equal(r.push, true);
    // 本機清掉 → 不上傳 null
    r = lib.mergeDeviceSettings({ ai: null }, { ai: { key: 'old' } }, base);
    assert.equal(r.merged.ai.key, 'old'); assert.equal(r.push, false);
    // 一樣 → 什麼都不做
    r = lib.mergeDeviceSettings({ ai: { key: 'old' } }, { ai: { key: 'old' } }, base);
    assert.equal(r.push, false); eq(r.apply, []);
});

test('新裝置設定連結只含用戶端 ID，可解回；格式不對就拒絕', () => {
    const p = lib.encodeSettingsLink(CID);
    assert.match(p, /^[A-Za-z0-9_-]+$/);
    assert.equal(lib.decodeSettingsLink(p), CID);
    const raw = Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString();
    eq(JSON.parse(raw), { c: CID });
    assert.equal(lib.decodeSettingsLink(lib.encodeSettingsLink('evil.example.com')), null);
    assert.equal(lib.decodeSettingsLink('!!!'), null);
});

function fakeDrive() {
    const calls = [];
    const files = {};
    const res = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
    const fetchFn = async (url, opts = {}) => {
        calls.push({ url, opts });
        if (url.includes('/files?') && !url.includes('upload')) return res(200, { files: Object.keys(files).map(id => ({ id })) });
        if (url.includes('upload/drive/v3/files?uploadType=multipart')) {
            const json = opts.body.split('\r\n\r\n')[2].split('\r\n--')[0];
            files.f1 = json; return res(200, { id: 'f1' });
        }
        const m = /files\/([^?]+)\?/.exec(url);
        if (m && opts.method === 'PATCH') { files[m[1]] = opts.body; return res(200, { id: m[1] }); }
        if (m) return files[m[1]] ? res(200, files[m[1]]) : res(404, 'not found');
        return res(500, 'unexpected');
    };
    return { calls, files, fetchFn };
}

test('DriveAppData：建立、尋找、讀取、更新都在 appDataFolder，帶授權標頭', async () => {
    const d = fakeDrive();
    const drive = new lib.DriveAppData('tok', d.fetchFn);
    assert.equal(await drive.find(), null);
    const id = await drive.create({ settings: { ai: { key: 'x' } } });
    assert.equal(id, 'f1');
    assert.match(d.calls[1].opts.body, /"parents":\["appDataFolder"\]/);
    assert.equal(await drive.find(), 'f1');
    assert.match(d.calls[2].url, /spaces=appDataFolder/);
    eq((await drive.read('f1')).settings.ai, { key: 'x' });
    await drive.update('f1', { settings: { ai: { key: 'y' } } });
    assert.equal(JSON.parse(d.files.f1).settings.ai.key, 'y');
    assert.ok(d.calls.every(c => c.opts.headers.Authorization === 'Bearer tok'));
});

test('DriveAppData：沒啟用 Drive API、授權過期 → 看得懂的錯誤', async () => {
    const mk = (status, text) => new lib.DriveAppData('t', async () => ({ ok: false, status, text: async () => text }));
    await assert.rejects(mk(403, '{"error":{"status":"PERMISSION_DENIED","details":[{"reason":"SERVICE_DISABLED"}]}}').find(), /啟用「Google Drive API」/);
    await assert.rejects(mk(401, '').find(), e => e.expired === true);
    await assert.rejects(mk(403, 'Request had insufficient authentication scopes.').find(), e => e.scope === true);
});

function syncApp(drive) {
    const app = makeApp(lib, []);
    app.deviceId = 'dev';
    app.cloud = { configured: false, cfg: null, connected: [], async connect(cfg) { this.connected.push(cfg); this.cfg = cfg; this.configured = true; } };
    app._driveClient = () => drive;
    app.gcalSync = async () => null;
    ls.setItem('todoGcalToken', JSON.stringify({ token: 't', exp: Date.now() + 3600e3, scope: `https://www.googleapis.com/auth/calendar.readonly ${lib.DRIVE_APPDATA_SCOPE}` }));
    return app;
}

test('設定同步流程：第一台上傳 → 新裝置用連結＋登入後全部套用 → 再同步沒有變化', async () => {
    const d = fakeDrive();
    const drive = new lib.DriveAppData('t', d.fetchFn);
    // 第一台
    seedDevice();
    ls.setItem(lib.SETTINGS_SYNC_KEY, JSON.stringify({ enabled: true }));
    const a = syncApp(drive);
    let r = await a.settingsSync();
    assert.equal(r.pushed, true);
    const doc = JSON.parse(d.files.f1);
    assert.equal(doc.settings.sync.token, GH.token);
    assert.equal(doc.settings.ai.key, 'AIzaTESTONLY_abcdefghijklmnop');

    // 新裝置：只有連結帶進來的用戶端 ID
    ls.clear();
    ls.setItem('todoGcalConfig', JSON.stringify({ clientId: CID }));
    ls.setItem(lib.SETTINGS_SYNC_KEY, JSON.stringify({ enabled: true }));
    const b = syncApp(drive);
    r = await b.settingsSync();
    eq([...r.applied].sort(), ['ai', 'digest', 'gcal', 'sync']);
    assert.equal(r.pushed, false);
    eq(JSON.parse(JSON.stringify(b.cloud.connected[0])), GH);
    assert.equal(ls.getItem(lib.AI_KEY_STORAGE), 'AIzaTESTONLY_abcdefghijklmnop');
    const g = JSON.parse(ls.getItem('todoGcalConfig'));
    assert.equal(g.enabled, true); assert.equal(g.calendars, 'primary, work'); assert.equal(g.futureDays, 30);
    const dg = JSON.parse(ls.getItem(lib.DIGEST_CFG_KEY));
    assert.equal(dg.enabled, true); assert.equal(dg.key, 'k');

    // 再同步一次：沒有要套用或上傳的
    ls.setItem(lib.SYNC_CFG_KEY, JSON.stringify(GH));   // 假 cloud.connect 不會寫 localStorage，手動補上
    r = await b.settingsSync();
    eq(r.applied, []); assert.equal(r.pushed, false);

    // 新裝置改了 AI Key → 上傳
    ls.setItem(lib.AI_KEY_STORAGE, 'AIzaNEWKEY_TESTONLY_zzzzzzzzzz');
    r = await b.settingsSync();
    assert.equal(r.pushed, true);
    assert.equal(JSON.parse(d.files.f1).settings.ai.key, 'AIzaNEWKEY_TESTONLY_zzzzzzzzzz');
});

test('設定同步：授權沒有 drive.appdata 權限時，自動同步什麼都不做；停用時不跑', async () => {
    ls.clear();
    ls.setItem(lib.SETTINGS_SYNC_KEY, JSON.stringify({ enabled: true }));
    const app = syncApp({ find: async () => { throw new Error('不該連線'); } });
    ls.setItem('todoGcalToken', JSON.stringify({ token: 't', exp: Date.now() + 3600e3, scope: 'https://www.googleapis.com/auth/calendar.readonly' }));
    assert.equal(await app.settingsSync(), null);
    ls.setItem(lib.SETTINGS_SYNC_KEY, JSON.stringify({ enabled: false }));
    assert.equal(await app.settingsSync({ interactive: true }), null);
});

test('設定同步：雲端同步套用失敗 → 不把本機舊值上傳，下次再套用', async () => {
    const d = fakeDrive();
    const drive = new lib.DriveAppData('t', d.fetchFn);
    d.files.f1 = JSON.stringify({ settings: { sync: GH } });
    ls.clear();
    ls.setItem(lib.SETTINGS_SYNC_KEY, JSON.stringify({ enabled: true }));
    const app = syncApp(drive);
    app.cloud.connect = async () => { throw new Error('網路錯誤'); };
    let r = await app.settingsSync();
    eq(r.failed, ['sync']); assert.equal(r.pushed, false);
    assert.match(app.settingsSyncMeta().lastError, /雲端同步套用失敗/);
    app.cloud.connect = async function (cfg) { this.cfg = cfg; this.configured = true; };
    r = await app.settingsSync();
    eq(r.applied, ['sync']); eq(r.failed, []);
});
