// v8.13.0 每日成果拆分、多行顯示、[[wikilink]]
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const plain = x => JSON.parse(JSON.stringify(x));
const D1 = '2026-12-27', D2 = '2026-12-28', D3 = '2026-12-29';
const at = (day, h) => new Date(`${day}T${String(h).padStart(2, '0')}:00:00`).toISOString();
const T = (id, extra = {}) => ({ id, title: id, date: D1, time: '09:00', estimatedTime: '30min', blocks: null, category: 'career', taskType: 'goal', tags: [], completed: false, ...extra });
const doneSub = (id, parentId, day, min = 30, extra = {}) => T(id, { parentId, date: '', time: null, completed: true, completedAt: at(day, 10), completedDate: day, actualTime: min, ...extra });
const get = (app, id) => plain(app.getTaskById(id) || null);

test('2b 任務、兩個子任務：第一天做完一個，隔天剩 1b 和一個子任務，做完的留在第一天', () => {
    const app = makeApp(lib, [T('p', { estimatedTime: '30plus', blocks: 2, completedBlocks: 1, blockTimes: [40], actualTime: 40 }), doneSub('a', 'p', D1, 40), T('b', { parentId: 'p', date: '' })]);
    assert.equal(app.splitDoneSegments(D1), 0);   // 當天不拆
    assert.equal(app.splitDoneSegments(D2), 1);
    const p = get(app, 'p'), d = get(app, 'p_s0');
    assert.deepEqual([p.estimatedTime, p.blocks, p.completed, p.actualTime], ['30min', null, false, null]);
    assert.deepEqual(plain(app.getSubtasks('p').map(s => s.id)), ['b']);
    assert.deepEqual(plain(app.getSubtasks('p_s0').map(s => s.id)), ['a']);
    assert.deepEqual([d.completed, d.completedDate, d.date, d.estimatedTime, d.actualTime, d.recurring], [true, D1, D1, '30min', 40, null]);
    assert.ok(lib.actualSpanOn(app.getTaskById('p_s0'), D1));
    assert.equal(app.splitDoneSegments(D2), 0);   // 不會重複拆
});

test('沒有子任務的多 block：跨兩天各自移出，剩下的段數、用時、獎勵都扣掉', () => {
    const app = makeApp(lib, [T('p', { estimatedTime: '30plus', blocks: 4, completedBlocks: 3, blockTimes: [20, 30, 35], blockAt: [at(D1, 9), at(D1, 10), at(D2, 9)], actualTime: 85, rewardUnits: 3 })]);
    assert.equal(app.splitDoneSegments(D3), 2);
    assert.deepEqual([get(app, 'p_s0').blocks, get(app, 'p_s0').completedBlocks, get(app, 'p_s0').actualTime, get(app, 'p_s0').completedDate], [2, 2, 50, D1]);
    assert.deepEqual([get(app, 'p_s2').estimatedTime, get(app, 'p_s2').actualTime, get(app, 'p_s2').completedDate], ['30min', 35, D2]);
    const p = get(app, 'p');
    assert.deepEqual([p.estimatedTime, p.completedBlocks, p.actualTime, p.rewardUnits], ['30min', 0, null, 0]);
});

test('當天就把剩下的改到明天：馬上拆；不限期的等換日；沒做的不拆', () => {
    const half = { estimatedTime: '30plus', blocks: 2, completedBlocks: 1, blockTimes: [30], blockAt: [at(D1, 9)], actualTime: 30 };
    const app = makeApp(lib, [T('m', { ...half, date: D2 }), T('u', { ...half, date: '9999-12-31' }), T('z', { estimatedTime: '30plus', blocks: 2, date: D2 })]);
    assert.equal(app.splitDoneSegments(D1), 1);
    assert.deepEqual([get(app, 'm').date, get(app, 'm_s0').date, get(app, 'm_s0').time], [D2, D1, null]);
    assert.equal(app.splitDoneSegments(D2), 1);
    assert.deepEqual([get(app, 'u').date, get(app, 'u_s0').date], ['9999-12-31', D1]);
});

test('子任務比 block 多按比例分；只差主任務沒勾、日曆活動不拆；查不到完成時間不拆', () => {
    const sub = (id, p) => T(id, { parentId: p, date: '', estimatedTime: '10min' });
    const app = makeApp(lib, [
        T('p', { estimatedTime: '30plus', blocks: 2, completedBlocks: 1 }), doneSub('a', 'p', D1, 59, { estimatedTime: '10min' }), sub('b', 'p'), sub('c', 'p'),
        T('all', { estimatedTime: '30plus', blocks: 2, completedBlocks: 2 }), doneSub('d', 'all', D1), doneSub('e', 'all', D1),
        T('g', { gcal: { id: 'x' } }), doneSub('f', 'g', D1), T('h', { parentId: 'g' }),
        T('old', { estimatedTime: '30plus', blocks: 2, completedBlocks: 1, blockTimes: [30] })
    ]);
    assert.equal(app.splitDoneSegments(D2), 1);
    assert.equal(get(app, 'p').estimatedTime, '30min');
    assert.equal(app.getSubtasks('p').length, 2);
});

test('兩台裝置各自拆，合併後只有一份，沒有衝突', () => {
    const make = () => {
        const app = makeApp(lib, [T('p', { estimatedTime: '30plus', blocks: 2, completedBlocks: 1, updatedAt: 1, orderAt: 1 }), doneSub('a', 'p', D1, 30, { updatedAt: 1, orderAt: 1 }), T('b', { parentId: 'p', date: '', updatedAt: 1, orderAt: 1 })]);
        app.splitDoneSegments(D2);
        return app;
    };
    const strip = t => { const { updatedAt, orderAt, ...r } = plain(t); return r; };
    const a = make(), b = make();
    assert.deepEqual(a.tasks.map(strip), b.tasks.map(strip));
    const st = x => ({ tasks: x.tasks, tags: [], overdueLossLog: [], deletedTasks: {}, catalog: x.catalog });
    assert.equal(lib.mergeStates(plain(st(a)), plain(st(b)), Date.now()).tasks.length, 4);
});

test('迴圈任務拆過後，下一次仍照原本大小；自己改了預計時間就照新的', () => {
    const rec = { enabled: true, interval: 7, mode: 'fixed' };
    const mk = () => makeApp(lib, [T('p', { estimatedTime: '30plus', blocks: 3, completedBlocks: 1, blockTimes: [30], blockAt: [at(D1, 9)], recurring: rec })]);
    const finish = app => { app.updateTask('p', { completed: true }); app.createNextRecurringTask(app.getTaskById('p')); return plain(app.tasks.find(t => t.id === 'p~1')); };
    const a = mk(); a.splitDoneSegments(D2);
    assert.equal(get(a, 'p').blocks, 2);
    assert.equal(finish(a).blocks, 3);
    const b = mk(); b.splitDoneSegments(D2); b.updateTask('p', { estimatedTime: '30plus', blocks: 5 });
    assert.equal(finish(b).blocks, 5);
});

test('多行內容：一行一段並補 •，已有編號的不補；「上次」顯示最後一則完整內容', () => {
    assert.equal(lib.textLinesHtml('一行<b>'), '一行&lt;b&gt;');
    assert.equal(lib.textLinesHtml('甲\r\n\n2. 乙'), '<div class="tl-line dot">甲</div><div class="tl-line">2. 乙</div>');
    assert.equal(lib.lastNoteEntry('【Block 1/2】舊\n【Block 2/2】新一\n新二'), '【Block 2/2】新一\n新二');
    assert.equal(lib.lastNoteEntry('甲\n乙'), '甲\n乙');
});

test('[[wikilink]]：別名、標題、特殊字元與倉庫名稱；不被 Markdown 規則改壞', () => {
    assert.equal(lib.obsidianUrl('生統 筆記#公式', 'My Vault'), `obsidian://open?vault=My%20Vault&file=${encodeURIComponent('生統 筆記#公式')}`);
    const href = html => (html.match(/href="([^"]+)"/) || [])[1];
    assert.equal(href(lib.renderMarkdown('看 [[a_b_c*x*]] 完')), 'obsidian://open?file=a_b_c*x*');
    assert.match(lib.renderMarkdown('[[筆記|顯示]]'), /file=%E7%AD%86%E8%A8%98"[^>]*>顯示<\/a>/);
    assert.equal(href(lib.textLinesHtml("[[R&D \"x\"'s]]")), 'obsidian://open?file=R%26D%20%22x%22%27s');
    assert.doesNotMatch(lib.renderMarkdown('`[[a]]` [[]] [a](https://x.y)'), /obsidian/);
    const app = makeApp(lib, []);
    app.saveObsidianVault(' 筆記庫 ');
    assert.match(lib.wikiLinks('[[a]]'), /vault=%E7%AD%86%E8%A8%98%E5%BA%AB&amp;file=a"/);
    app.saveObsidianVault('');
});
