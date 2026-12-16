// v8.8.0 睡眠豁免：每日復盤（或勾了「睡眠時段也可以完成」的任務）在睡眠鎖定時仍可開始、完成；迴圈下一次沿用
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const plain = v => JSON.parse(JSON.stringify(v));
const task = (id, extra = {}) => ({ id, title: id, date: '2026-12-15', time: null, estimatedTime: '10min', blocks: null, completedBlocks: 0, category: 'review', tags: [], completed: false, ...extra });
const LOCKED = () => ({ quiet: true, locked: true, day: '2026-12-15' });

test('isSleepExempt：明確設定優先；沒設定時名稱「每日復盤」預設豁免', () => {
    assert.equal(lib.isSleepExempt(task('a', { title: '每日復盤' })), true);
    assert.equal(lib.isSleepExempt(task('a', { title: ' 每日復盤 ' })), true);
    assert.equal(lib.isSleepExempt(task('a', { title: '每日復盤', sleepExempt: false })), false);
    assert.equal(lib.isSleepExempt(task('a', { title: '週復盤' })), false);
    assert.equal(lib.isSleepExempt(task('a', { title: '週復盤', sleepExempt: true })), true);
    assert.equal(lib.isSleepExempt(null), false);
});

test('sleepBlocks：鎖定時豁免任務（含其子任務）放行，其他照樣擋', () => {
    const app = makeApp(lib, [
        task('rev', { title: '每日復盤' }), task('sub', { title: '寫三格', parentId: 'rev' }),
        task('other', { title: '讀生化' }), task('off', { title: '每日復盤', sleepExempt: false }),
        task('flag', { title: '寫日記', sleepExempt: true })
    ]);
    app.checkSleepLock = () => {};
    app.sleepStatus = LOCKED;
    assert.equal(app.sleepBlocks('rev'), false);
    assert.equal(app.sleepBlocks('sub'), false);
    assert.equal(app.sleepBlocks('flag'), false);
    assert.equal(app.sleepBlocks('other'), true);
    assert.equal(app.sleepBlocks('off'), true);
    assert.equal(app.sleepBlocks(), true);   // 沒指定任務（例如批次標為完成、使用獎勵）仍擋
    // 緩衝中只放行緩衝任務，但豁免任務也放行
    app.sleepStatus = () => ({ quiet: true, locked: false, day: '2026-12-15', buffer: { taskId: 'other', title: '讀生化' } });
    assert.equal(app.sleepBlocks('rev'), false);
});

test('鎖定時：豁免任務的勾選走一般完成流程（跳出用時視窗）', () => {
    const app = makeApp(lib, [task('rev', { title: '每日復盤' })]);
    app.checkSleepLock = () => {};
    app.sleepStatus = LOCKED;
    let opened = null;
    app.openCompleteTimeModal = id => { opened = id; };
    app.finishSleepTask('rev');
    assert.equal(opened, 'rev');
    assert.equal(app.getTaskById('rev').completed, false);   // 按確認前不算完成（v8.5.3）
});

test('sleepExemptPending：睡眠日（含）以前、未完成、非子任務、非暫存區，依日期時刻排序', () => {
    const app = makeApp(lib, [
        task('r2', { title: '每日復盤', date: '2026-12-15', time: '20:10' }),
        task('r1', { title: '每日復盤', date: '2026-12-14', time: '20:10' }),
        task('done', { title: '每日復盤', date: '2026-12-15', completed: true }),
        task('tom', { title: '每日復盤', date: '2026-12-16' }),
        task('box', { title: '每日復盤', date: '9999-12-31' }),
        task('sub', { title: '每日復盤', parentId: 'r1' }),
        task('x', { title: '讀生化' })
    ]);
    assert.deepEqual(app.sleepExemptPending('2026-12-15').map(t => t.id), ['r1', 'r2']);
});

test('編輯表單：勾選＝true；原本豁免被取消＝false；其他不寫入', () => {
    assert.equal(lib.sleepExemptFormValue(true, null), true);
    assert.equal(lib.sleepExemptFormValue(false, null), undefined);
    assert.equal(lib.sleepExemptFormValue(false, task('a', { title: '每日復盤' })), false);
    assert.equal(lib.sleepExemptFormValue(false, task('a', { title: '讀書' })), undefined);
    assert.equal(lib.sleepExemptFormValue(true, task('a', { title: '讀書', sleepExempt: false })), true);
});

test('迴圈下一次沿用 sleepExempt；沒設定的不多出欄位（名稱預設仍有效）', () => {
    const rec = { enabled: true, interval: 1, completedCount: 0, mode: 'auto' };
    const a = task('a', { title: '寫日記', sleepExempt: true, recurring: rec, completed: true, completedDate: '2026-12-15' });
    const b = task('b', { title: '每日復盤', recurring: rec, completed: true, completedDate: '2026-12-15' });
    const app = makeApp(lib, [a, b]);
    app.createNextRecurringTask(app.getTaskById('a'));
    app.createNextRecurringTask(app.getTaskById('b'));
    const na = plain(app.tasks.find(t => t.id === lib.nextRecurringId(a)));
    const nb = plain(app.tasks.find(t => t.id === lib.nextRecurringId(b)));
    assert.equal(na.sleepExempt, true);
    assert.equal('sleepExempt' in nb, false);
    assert.equal(lib.isSleepExempt(nb), true);
});
