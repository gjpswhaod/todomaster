// v8.8.1 匯入課表：Notion 課程資料庫 → 固定時間的課表卡片（時間換算、重複次數、跳過停課／考試）
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const plain = v => JSON.parse(JSON.stringify(v));

test('parseCourseTime：Notion 的「\\:」、全形冒號、多個時段、同段多個星期', () => {
    assert.deepEqual(plain(lib.parseCourseTime('一 9\\:10-11\\:00, 三 10\\:10-12\\:00')), [
        { dow: 1, start: '09:10', end: '11:00' }, { dow: 3, start: '10:10', end: '12:00' }
    ]);
    assert.deepEqual(plain(lib.parseCourseTime('三 8:00-9:50')), [{ dow: 3, start: '08:00', end: '09:50' }]);
    assert.deepEqual(plain(lib.parseCourseTime('週五 15：20～17：10')), [{ dow: 5, start: '15:20', end: '17:10' }]);
    assert.deepEqual(plain(lib.parseCourseTime('二四 13:10-15:00')), [
        { dow: 2, start: '13:10', end: '15:00' }, { dow: 4, start: '13:10', end: '15:00' }
    ]);
    assert.deepEqual(plain(lib.parseCourseTime('')), []);
    assert.deepEqual(plain(lib.parseCourseTime('一 11:00-9:00')), []);   // 結束早於開始
});

test('normalizeCourseDate：補零、接「(六)」、不合法日期', () => {
    assert.equal(lib.normalizeCourseDate('2026-12-19(六)'), '2026-12-19');
    assert.equal(lib.normalizeCourseDate('2027/1/8'), '2027-01-08');
    assert.equal(lib.normalizeCourseDate('2026-02-30'), '');
    assert.equal(lib.normalizeCourseDate('第 3 週'), '');
});

const BIOCHEM = {
    name: '生物化學（一）', time: '一 9\\:10-11\\:00, 三 10\\:10-12\\:00', location: '醫學院第一講堂', url: 'https://app.notion.com/p/x',
    sessions: [
        { date: '2026-12-07', topic: 'Biochemical signaling', note: '授課：鄭宏祺' },
        { date: '2026-12-09', topic: 'Biochemical signaling', note: '' },
        { date: '2026-12-14', topic: 'Introduction of metabolism', note: '' },
        { date: '2026-12-16', topic: 'Introduction of metabolism', note: '' },
        { date: '2026-12-21', topic: 'Glycolysis', note: '授課：陳昌熙（觀念要現場聽）' },
        { date: '2026-12-23', topic: '停課：考試補假', note: '' },
        { date: '2026-12-28', topic: 'Glycogen', note: '' },
        { date: '2026-12-30', topic: '', note: '' },
        { date: '2027-01-09', topic: '期末考', note: '週六；4樓實驗室' }
    ]
};

test('buildCoursePlan：上課星期的列＝堂次；停課／考試跳過；非上課星期不建立；今天以前只計數', () => {
    const plan = lib.buildCoursePlan(lib.parseCourseImport(JSON.stringify({ courses: [BIOCHEM] })), '2026-12-16');
    const c = plan.courses[0];
    assert.equal(c.total, 7);                           // 9 列 − 停課 1 − 週六期末考 1
    assert.deepEqual(plain(c.skipped), [{ date: '2026-12-23', reason: '停課：考試補假' }]);
    assert.deepEqual(plain(c.ignored), [{ date: '2027-01-09', topic: '期末考' }]);
    assert.equal(c.created, 4);                         // 12-16、12-21、12-28、12-30
    const occ = plan.occurrences;
    assert.deepEqual(plain(occ.map(o => `${o.date} ${o.start}-${o.end} ${o.n}/${o.total}`)), [
        '2026-12-16 10:10-12:00 4/7', '2026-12-21 09:10-11:00 5/7', '2026-12-28 09:10-11:00 6/7', '2026-12-30 10:10-12:00 7/7'
    ]);
    assert.match(occ[0].id, /^course_[0-9a-z]+_20261216_1010$/);
});

test('跳過規則：停課、期中／期末考、Exam、Midterm/Final、考試、非同步；小考與聽力測驗照常上課', () => {
    const rows = [
        ['2026-12-01', 'Nonparametric Tests', '小考CH8'],
        ['2026-12-08', '聽力測驗', ''],
        ['2026-12-15', 'Exam. III (up to 12/30)', ''],
        ['2026-12-22', '', '颱風假停課'],
        ['2026-12-29', '**Final**', ''],
        ['2027-01-05', '非同步線上', ''],
        ['2027-01-12', '', '考試'],
        ['2027-01-19', '期中考 Mid-term examination', '']
    ];
    const plan = lib.buildCoursePlan([{ name: 'X', time: '二 15:20-17:10', location: '', url: '', sessions: rows.map(([date, topic, note]) => ({ date, topic: topic.replace(/\*/g, ''), note })) }], '2026-11-01');
    assert.equal(plan.courses[0].total, 2);
    assert.deepEqual(plain(plan.courses[0].skipped.map(x => x.date)), ['2026-12-15', '2026-12-22', '2026-12-29', '2027-01-05', '2027-01-12', '2027-01-19']);
});

test('沒有進度表的課：從今天起每週一次，到其他課最後一堂的日期；沒時間的課給警告', () => {
    const plan = lib.buildCoursePlan([
        { name: 'A', time: '三 8:00-9:50', location: '', url: '', sessions: [{ date: '2027-01-06', topic: 'x', note: '' }] },
        { name: 'B', time: '五 10:10-12:00', location: '', url: '', sessions: [] },
        { name: 'OD', time: '', location: '', url: '', sessions: [] }
    ], '2026-12-16');
    const b = plan.courses[1];
    assert.equal(b.fallback, true);
    assert.deepEqual(plain(plan.occurrences.filter(o => o.name === 'B').map(o => o.date)), ['2026-12-18', '2026-12-25', '2027-01-01']);
    assert.equal(plan.courses[2].warn, '沒有課程時間');
});

test('parseCourseText：Notion 複製的表格（tab 分隔，有表頭）只看主題與備註欄，不看上課心得', () => {
    const text = [
        '# 日文（五） | 四 15\\:20-17\\:10 | 唯農大樓7206',
        '週次\t日期\t主題\t上課心得\t備註（放假、教師、地點變更等）',
        '14\t2026-12-10\t意向型-3\t我請假了也想考試\t',
        '15\t2026-12-17\t看電影\t\t',
        '16\t2026-12-24\t期末考\t\t',
        '',
        '課程：生物統計學',
        '時間：二 15:20-17:10',
        '地點：經緯廳',
        '| 週次 | 日期 | 主題 | 上課心得 | 備註 |',
        '| --- | --- | --- | --- | --- |',
        '| 16 | 2026-12-22 | Data Visualization (CH12) |  | 小考 |',
        '| 17 | 2026-12-29 | 期末考 |  |  |'
    ].join('\n');
    const courses = lib.parseCourseImport(text);
    assert.equal(courses.length, 2);
    assert.equal(courses[0].location, '唯農大樓7206');
    const plan = lib.buildCoursePlan(courses, '2026-12-01');
    assert.equal(plan.courses[0].total, 2);             // 心得裡的「請假」「考試」不算
    assert.equal(plan.courses[0].skipped.length, 1);
    assert.equal(plan.courses[1].total, 1);
    assert.equal(plan.occurrences.find(o => o.name === '生物統計學').note, '小考');
});

test('parseCourseImport：格式錯誤給中文訊息', () => {
    assert.throws(() => lib.parseCourseImport(''), /請貼上課表/);
    assert.throws(() => lib.parseCourseImport('{bad'), /JSON 格式錯誤/);
    assert.throws(() => lib.parseCourseImport('{"x":1}'), /courses/);
});

test('courseOccurrenceFields＋fixedMinutes：110 分鐘的課算 110 分（不是 4 個 block 的 120）', () => {
    const f = lib.courseOccurrenceFields({ name: '生物統計學', date: '2026-12-22', start: '15:20', end: '17:10', topic: 'Data Visualization', note: '小考', location: '經緯廳', n: 15, total: 16 });
    assert.equal(f.title, '📚 生物統計學');
    assert.equal(f.time, '15:20');
    assert.equal(f.estimatedTime, '30plus');
    assert.equal(f.blocks, 4);
    assert.equal(f.description, '第 15/16 堂｜Data Visualization\n📝 小考\n📍 經緯廳');
    const t = { ...f, course: { end: '17:10' } };
    assert.equal(lib.fixedMinutes(t), 110);
    assert.equal(lib.getTaskPlannedMinutes(t), 110);
});

function importApp(tasks = []) {
    const app = makeApp(lib, tasks);
    app.saveToStorage = () => {};
    return app;
}

test('courseApply：建立鎖定卡片；重新匯入會更新、刪除改期的堂次，已完成的保留', () => {
    const app = importApp();
    const plan = lib.buildCoursePlan([BIOCHEM], '2026-12-16');
    const r1 = app.courseApply(plan, '2026-12-16');
    assert.deepEqual(plain(r1), { added: 4, updated: 0, removed: 0 });
    const first = app.tasks[0];
    assert.equal(first.category, 'career');
    assert.equal(lib.isFixedTask(first), true);
    assert.equal(lib.isCourseTask(first), true);
    assert.equal(first.course.end, '12:00');
    // 不能改時間、不能刪除
    app.updateTask(first.id, { time: '13:00', title: '改名' });
    assert.equal(first.time, '10:10');
    assert.match(app.notifications.pop(), /課表時間固定/);
    assert.equal(app.deleteTask(first.id), false);
    // 完成第一堂，再把 12-28 改成停課後重新匯入
    first.completed = true;
    const b2 = JSON.parse(JSON.stringify(BIOCHEM));
    b2.sessions.find(s => s.date === '2026-12-28').topic = '停課：調課';
    const r2 = app.courseApply(lib.buildCoursePlan([b2], '2026-12-16'), '2026-12-16');
    assert.equal(r2.removed, 1);
    assert.ok(!app.tasks.some(t => t.date === '2026-12-28'));
    assert.ok(app.tasks.some(t => t.id === first.id && t.completed));
    // 堂數變少 → n/total 更新
    assert.match(app.tasks.find(t => t.date === '2026-12-30').description, /^第 6\/6 堂/);
    // 清除課表：已完成的留著
    assert.equal(app.courseClear('2026-12-16'), 2);
    assert.deepEqual(plain(app.tasks.map(t => t.id)), [first.id]);
});

test('courseApply 只刪同一門課的堂次，其他課不受影響', () => {
    const app = importApp();
    app.courseApply(lib.buildCoursePlan([BIOCHEM, { name: '免疫學', time: '三 8:00-9:50', location: '', url: '', sessions: [{ date: '2026-12-23', topic: 'Autoimmune', note: '' }] }], '2026-12-16'), '2026-12-16');
    assert.equal(app.tasks.length, 5);
    const r = app.courseApply(lib.buildCoursePlan([{ ...BIOCHEM, sessions: [] , time: '' }, { name: '免疫學', time: '三 8:00-9:50', location: '', url: '', sessions: [{ date: '2026-12-23', topic: 'Autoimmune', note: '' }] }], '2026-12-16'), '2026-12-16');
    assert.equal(r.removed, 0);                         // 生化這次沒有時間 → 不動它的卡片
    assert.equal(app.tasks.length, 5);
});

test('scheduleError：和上課時間重疊就擋，剛好接在前後可以', () => {
    const tasks = [{ id: 'c1', date: '2026-12-22', time: '15:20', estimatedTime: '30plus', blocks: 4, course: { name: '生物統計學', end: '17:10' } }];
    assert.match(lib.scheduleError(tasks, '2026-12-22', '16:00', 30), /15:20–17:10 生物統計學/);
    assert.match(lib.scheduleError(tasks, '2026-12-22', '15:00', 30), /重疊/);
    assert.equal(lib.scheduleError(tasks, '2026-12-22', '14:50', 30), '');
    assert.equal(lib.scheduleError(tasks, '2026-12-22', '17:10', 30), '');
    assert.equal(lib.scheduleError(tasks, '2026-12-23', '16:00', 30), '');
    assert.equal(lib.scheduleError(tasks, '2026-12-22', '16:00', 30, 'c1'), '');
});

test('v8.8.2：在「匯入備份檔」選到課表檔 → 轉到匯入課表，不報「缺少 tasks」', async () => {
    const app = importApp();
    let opened = null;
    app.openCourseModal = t => { opened = t; };
    const json = JSON.stringify({ courses: [BIOCHEM] });
    await app.importBackupFile({ text: async () => json });
    assert.equal(opened, json);
    assert.match(app.notifications.pop(), /課表檔/);
    assert.equal(app.tasks.length, 0);
});

test('v8.8.4 busyBlocksOn：睡眠＋日曆活動＋課表都是不可排時段，一般任務不算；日曆活動也擋', () => {
    const tasks = [
        { id: 'c', date: '2026-12-16', time: '10:10', estimatedTime: '30plus', blocks: 4, course: { name: '生化', end: '12:00' } },
        { id: 'g', date: '2026-12-16', time: '14:00', estimatedTime: '30min', blocks: null, gcal: { color: '#ff0000' } },
        { id: 'n', date: '2026-12-16', time: '09:00', estimatedTime: '30min', blocks: null },
        { id: 'g2', date: '2026-12-16', time: null, estimatedTime: 'non-continuous', gcal: {} }
    ];
    assert.deepEqual(plain(lib.busyBlocksOn(tasks, '2026-12-16').filter(b => b.kind !== 'meal').map(b => [b.task ? b.task.id : b.kind, b.start, b.end])),
        [['sleep', 0, 360], ['c', 610, 720], ['g', 840, 870], ['sleep', 1380, 1440]]);
    assert.match(lib.scheduleError(tasks, '2026-12-16', '13:45', 30), /📅 14:00–14:30/);
    assert.equal(lib.scheduleError(tasks, '2026-12-16', '14:30', 30), '');
    assert.match(lib.scheduleError(tasks, '2026-12-16', '22:45', 30), /超過 23:00|盥洗/);   // v8.9.2 22:00–23:00 預設是盥洗
    assert.equal(lib.scheduleError(tasks, '2026-12-16', '09:00', 30, 'n'), '');
});

test('v8.8.6 completeFixedTask：用時＝預計時間、產出進今日產出，不給獎勵', () => {
    const app = importApp();
    app.courseApply(lib.buildCoursePlan([BIOCHEM], '2026-12-16'), '2026-12-16');
    const t = app.tasks[0];
    const logged = [];
    app.logSleepOutput = (cell, text) => logged.push([cell, text]);
    app.completeFixedTask(t.id, '代謝總論：ATP 流向');
    assert.equal(t.completed, true);
    assert.equal(t.actualTime, 110);
    assert.deepEqual(plain(logged), [['📚 生物化學（一）', '代謝總論：ATP 流向']]);
});

test('v8.8.8 課表完成：給 Notion 網址就開新分頁；被擋時提示', () => {
    const app = importApp();
    app.courseApply(lib.buildCoursePlan([BIOCHEM], '2026-12-16'), '2026-12-16');
    const t = app.tasks[0];
    app.logSleepOutput = () => {};
    const opened = [];
    const prev = lib.window.open;
    try {
        lib.window.open = (url, target) => { opened.push([url, target]); return {}; };
        app.completeFixedTask(t.id, '', t.course.url);
        assert.deepEqual(opened, [['https://app.notion.com/p/x', '_blank']]);
        assert.equal(t.completed, true);

        const app2 = importApp();
        app2.courseApply(lib.buildCoursePlan([BIOCHEM], '2026-12-16'), '2026-12-16');
        lib.window.open = () => null;   // 瀏覽器擋下彈出視窗
        app2.completeFixedTask(app2.tasks[0].id, '', 'https://app.notion.com/p/x');
        assert.match(app2.notifications.at(-1), /被瀏覽器擋下/);
    } finally { lib.window.open = prev; }
});
