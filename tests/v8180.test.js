// v8.18.0 每月封存與每週占比：原文先寫進封存檔，成功才壓縮／清除；清除後只留每週占比
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const plain = v => JSON.parse(JSON.stringify(v));
const today = lib.localDateStr();
const ago = n => lib.addDaysToDate(today, -n);
const done = (id, n, extra = {}) => ({ id, title: id, description: '原文 ' + id, date: ago(n), completed: true, completedDate: ago(n), estimatedTime: '30min', category: 'career', tags: [], actualTime: 20, updatedAt: 1, ...extra });

// 假的 GitHub 資料 repo（只有內容與 sha）
function fakeRepo(files = {}) {
    const repo = {
        files, puts: [], failArchive: null, beforePush: null,
        pull: async (_etag, path = 'state.json') => (path in files ? { sha: files[path].sha, text: files[path].text } : { missing: true }),
        push: async (text, sha, _msg, path = 'state.json') => {
            if (repo.beforePush) { const f = repo.beforePush; repo.beforePush = null; f(); }
            if (repo.failArchive) throw repo.failArchive;
            if ((files[path] ? files[path].sha : null) !== (sha || null)) throw new lib.SyncError('x', 'conflict');
            files[path] = { sha: 's' + repo.puts.length + path, text };
            repo.puts.push(path);
            return { sha: files[path].sha };
        }
    };
    return repo;
}
const archived = repo => Object.entries(repo.files).filter(([p]) => p.startsWith('archive/')).flatMap(([, f]) => JSON.parse(f.text).tasks);
function syncedApp(tasks) {
    const app = makeApp(lib, tasks);
    app.cloud = { configured: true, now: () => Date.now(), markDirty() {} };
    return app;
}

test('一週＝週日～週六（和 Toggl 相同）：週次、跨年、日期範圍', () => {
    assert.equal(lib.shareWeekStart('2026-12-26'), '2026-12-20');
    assert.equal(lib.shareWeekStart('2026-12-27'), '2026-12-27');
    assert.equal(lib.shareWeekKey('2026-12-20'), '2026-W52');
    assert.equal(lib.shareWeekKey('2026-12-26'), '2026-W52');
    assert.equal(lib.shareWeekKey('2026-12-27'), '2026-W53');
    assert.equal(lib.shareWeekKey('2027-01-02'), '2026-W53');
    assert.equal(lib.shareWeekKey('2027-01-03'), '2027-W01');
    assert.deepEqual(plain(lib.shareWeekRange('2026-W52')), { start: '2026-12-20', end: '2026-12-26' });
    assert.deepEqual(plain(lib.shareWeekRange('2026-W01')), { start: '2025-12-28', end: '2026-01-03' });
    for (let d = '2024-12-20'; d < '2028-02-01'; d = lib.addDaysToDate(d, 1)) assert.equal(lib.shareWeekRange(lib.shareWeekKey(d)).start, lib.shareWeekStart(d));
});

test('v8.18.0 週一起算的 w_ 紀錄不再使用', () => {
    const c = lib.normalizeCatalog({ share: { 'w_2026-W50': { fz: 1, at: 1 }, 's_2026-W50': { fz: 1, at: 1 }, 't_2026-W50': { at: 1 } } });
    assert.deepEqual(Object.keys(c.share).sort(), ['s_2026-W50', 't_2026-W50']);
});

test('先封存完整原文再壓縮；清除後只留每週占比；沒有刪除標記', async () => {
    const app = syncedApp([done('old', 40), done('mid', 10), done('new', 2), done('sub', 41, { parentId: 'x' }), { id: 'open', title: 'open', date: ago(50), completed: false }]);
    const repo = fakeRepo();
    assert.equal(app.purgeOldData(), 0);      // 封存前什麼都不清除、不壓縮
    assert.equal(app.autoCompress(), 0);
    assert.equal(await app.archiveCompleted(repo), 3);
    // 封存標記還沒上傳：先留著（否則雲端沒標記的那份會被合併回來）
    assert.deepEqual(plain(app.tasks.map(t => t.id)).sort(), ['mid', 'new', 'old', 'open', 'sub']);
    const cloudCopy = { ...app._exportState(), tasks: [done('old', 40), done('sub', 41, { parentId: 'x' })], catalog: lib.normalizeCatalog(null) };
    const merged = lib.mergeStates(app._exportState(), cloudCopy, { now: Date.now(), purgeCutoff: ago(28), archive: true });
    assert.deepEqual(plain(merged.tasks.map(t => t.id)).sort(), ['mid', 'new', 'open']);
    app.cloud.base = { tasks: Object.fromEntries(plain(app.tasks).map(t => [t.id, t])) };
    app._autoCompressQuiet();
    assert.deepEqual(plain(app.tasks.map(t => t.id)).sort(), ['mid', 'new', 'open']);
    assert.equal(app.tasks.find(t => t.id === 'mid').compressed, true);
    assert.equal(app.tasks.find(t => t.id === 'mid').description, undefined);
    const arch = archived(repo);
    assert.deepEqual(arch.map(t => t.id).sort(), ['mid', 'old', 'sub']);
    assert.ok(arch.every(t => t.description === '原文 ' + t.id && !t.compressed));
    assert.deepEqual(plain(app.deletedTasks), {});
    const rec = app.catalog.share['s_' + lib.shareWeekKey(ago(40))];
    assert.equal(rec.fz, 1);
    assert.equal(rec.min.career, 20);         // 子任務不重複計
    const n = repo.puts.length;
    await app.archiveCompleted(repo);         // 再跑一次不重寫檔案、占比不變
    assert.equal(repo.puts.length, n);
    assert.equal(app.catalog.share['s_' + lib.shareWeekKey(ago(40))], rec);
});

test('封存寫入失敗：任務不壓縮、不清除', async () => {
    const app = syncedApp([done('old', 40), done('mid', 10)]);
    const repo = fakeRepo();
    repo.failArchive = new lib.SyncError('GitHub 暫時出錯', 'server');
    await assert.rejects(app.archiveCompleted(repo));
    app._autoCompressQuiet();
    assert.equal(app.tasks.length, 2);
    assert.ok(app.tasks.every(t => !t.compressed && !t.arch && t.description));
});

test('封存檔損毀：不覆蓋它，也不清除任務', async () => {
    const path = `archive/${ago(40).slice(0, 7)}.json`;
    const app = syncedApp([done('old', 40)]);
    const repo = fakeRepo({ [path]: { sha: 'bad', text: '{oops' } });
    await assert.rejects(app.archiveCompleted(repo), e => e.kind === 'format');
    assert.equal(repo.files[path].text, '{oops');
    assert.equal(app.tasks.length, 1);
});

test('兩台同時封存（409）：重讀再併，兩邊的任務都在', async () => {
    const day = ago(40), path = `archive/${day.slice(0, 7)}.json`;
    const app = syncedApp([done('a', 40)]);
    const repo = fakeRepo();
    repo.beforePush = () => { repo.files[path] = { sha: 'other', text: JSON.stringify({ kind: 'tdm-archive', tasks: [done('b', 40)] }) }; };
    await app.archiveCompleted(repo);
    assert.deepEqual(archived(repo).map(t => t.id), ['a', 'b']);
});

test('封存檔裡的完整原文不會被壓縮版蓋掉', () => {
    const full = done('a', 20), comp = { ...full, compressed: true, description: undefined, updatedAt: 99 };
    assert.equal(lib.mergeArchiveTasks([full], [comp])[0].compressed, undefined);
    assert.equal(lib.mergeArchiveTasks([comp], [full])[0].compressed, undefined);
    assert.equal(lib.mergeArchiveTasks([full], [{ ...full, title: '改', updatedAt: 2 }])[0].title, '改');
});

test('封存後又取消完成、重新完成 → 要再封存一次', () => {
    const t = done('a', 10, { arch: ago(20) });
    assert.equal(lib.needsArchive(t, ago(7)), true);
    assert.equal(lib.needsArchive({ ...t, arch: ago(10) }, ago(7)), false);
});

test('等待網路時改過的任務不標記已封存', async () => {
    const app = syncedApp([done('a', 10)]);
    const repo = fakeRepo();
    repo.beforePush = () => { app.tasks[0].description = '剛剛改的'; };
    await app.archiveCompleted(repo);
    assert.equal(app.tasks[0].arch, undefined);
    await app.archiveCompleted(repo);
    assert.equal(app.tasks[0].compressed, true);
});

test('合併：還沒封存或占比未定案的任務不清除', () => {
    const day = ago(40), wk = 's_' + lib.shareWeekKey(day);
    const st = (tasks, share = {}) => ({ tasks, tags: [], overdueLossLog: [], deletedTasks: {}, catalog: { ...lib.normalizeCatalog(null), share } });
    const opts = { now: Date.now(), purgeCutoff: ago(28), archive: true };
    const run = (extra, share) => lib.mergeStates(st([done('a', 40, extra)], share), st([]), opts).tasks.length;
    assert.equal(run({}, { [wk]: { fz: 1, at: 1 } }), 1);
    assert.equal(run({ arch: day }, {}), 1);
    assert.equal(run({ arch: day }, { [wk]: { fz: 1, at: 1 } }), 0);
});

test('還沒和雲端同步過，不替占比定案；定案後任務少了也不重算', async () => {
    const app = syncedApp([done('a', 40)]);
    assert.equal(app._recordShares(), false);
    await app.archiveCompleted(fakeRepo());
    const key = 's_' + lib.shareWeekKey(ago(40));
    app.catalog.prefs = { cur: { ...lib.THRESHOLD_DEFAULTS, purgeDays: 90, at: 5 } };   // 清除天數改長
    lib.applyThresholdCatalog(app.catalog);
    app.tasks = [done('z', 40, { actualTime: 999 })];
    app._recordShares();
    assert.equal(app.catalog.share[key].min.career, 20);
    lib.applyThresholdCatalog(null);
});

test('占比分母是 24 小時 × 7 天；Toggl 歷史原樣列出、新到舊', () => {
    const app = makeApp(lib, [done('a', 0, { actualTime: 1008 })]);
    app.catalog.share = { 't_2026-W01': { week: '2026-W01', pct: { 睡覺: 38.9 }, at: 1 }, 't_2026-W02': { week: '2026-W02', pct: { 睡覺: 40.82 }, note: 'n', at: 1 } };
    assert.equal(plain(app.shareRows('tdm'))[0].pct.career.toFixed(4), '10.0000');
    assert.deepEqual(plain(app.shareRows('toggl')).map(r => r.week), ['2026-W02', '2026-W01']);
});

test('沒有雲端同步：照舊壓縮與清除，占比照留', () => {
    const app = makeApp(lib, [done('old', 40), done('mid', 10)]);
    app._autoCompressQuiet();
    assert.deepEqual(plain(app.tasks.map(t => t.id)), ['mid']);
    assert.equal(app.catalog.share['s_' + lib.shareWeekKey(ago(40))].fz, 1);
});
