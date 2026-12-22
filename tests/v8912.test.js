// v8.9.12 GitHub 回 5xx：顯示「暫時出錯，稍後自動重試」（黃色），依次數延後自動重送
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const cfg = { owner: 'me', repo: 'data', token: 't' };
const fakeRes = (status, body = {}) => ({
    status, ok: status >= 200 && status < 300,
    headers: { get: () => null },
    json: async () => body, text: async () => JSON.stringify(body)
});
function transportWith(status) {
    const t = new lib.GitHubTransport(cfg);
    t._fetch = async () => fakeRes(status);
    return t;
}
function makeCloud() {
    lib.localStorage.setItem(lib.SYNC_CFG_KEY, JSON.stringify(cfg));
    const c = new lib.CloudSync(makeApp(lib));
    c.renderStatus = () => {};
    return c;
}

test('寫入、讀取遇到 5xx → SyncError kind server，訊息說會自動重試', async () => {
    for (const status of [500, 502, 503]) {
        await assert.rejects(transportWith(status).push('{}', 'sha', 'm'), e => e.kind === 'server' && e.status === status && /暫時出錯.*自動重試/.test(e.message));
        await assert.rejects(transportWith(status).pull(null), e => e.kind === 'server');
    }
    // 4xx 仍是一般錯誤
    await assert.rejects(transportWith(400).push('{}', 'sha', 'm'), e => e.kind === 'http');
});

test('重送間隔：30 秒、1、2、5、10 分鐘，之後維持 10 分鐘', () => {
    assert.deepEqual([1, 2, 3, 4, 5, 6, 9].map(lib.syncRetryDelay), [30000, 60000, 120000, 300000, 600000, 600000, 600000]);
});

test('5xx → 狀態 retry（黃色 ⏳，不是紅色 ❌），排定重送；成功後歸零', () => {
    const c = makeCloud();
    c.meta.dirty = true;
    const before = Date.now();
    c._handleError(new lib.SyncError('GitHub 暫時出錯（HTTP 500），稍後自動重試', 'server'));
    assert.equal(c.state, 'retry');
    assert.equal(c._retryCount, 1);
    assert.ok(c._retryAt >= before + 30000 && c._retryAt <= Date.now() + 30000);
    const v = c.statusView();
    assert.equal(v.cls, 'warn');
    assert.ok(!v.text.includes('❌'));
    assert.match(v.text, /GitHub 暫時出錯，稍後自動重試（有待上傳變更）/);
    c._handleError(new lib.SyncError('x', 'server'));
    assert.equal(c._retryCount, 2);
    assert.ok(c._retryAt >= before + 60000);
    c._setState('idle');
    assert.equal(c._retryCount, 0);
    assert.equal(c._retryTimer, null);
});

test('等待重送期間自動觸發不動作，手動同步照常', async () => {
    const c = makeCloud();
    c._handleError(new lib.SyncError('x', 'server'));
    let ran = 0;
    c._run = async () => { ran++; };
    await c.syncNow('poll');
    await c.syncNow('push');
    assert.equal(ran, 0);
    await c.syncNow('manual');
    assert.equal(ran, 1);
    c._clearRetry();
});

test('其他錯誤仍是紅色 ❌', () => {
    const c = makeCloud();
    c._handleError(new lib.SyncError('寫入失敗（HTTP 400）', 'http'));
    assert.equal(c.state, 'error');
    assert.equal(c.statusView().cls, 'err');
});
