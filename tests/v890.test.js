// v8.9.0 固定用餐時段：早餐 30、午餐 40、晚餐 90 分鐘，不可排任務、不和其他時段重疊、可調整並同步
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, makeApp } = require('./load-app');

const lib = loadApp();
const plain = x => JSON.parse(JSON.stringify(x));
const D = '2099-12-01';
const meals = blocks => plain(blocks.filter(b => b.kind === 'meal').map(b => [b.meal, b.start, b.end]));
const at = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };

test('預設：早餐 30、午餐 40、晚餐 30、盥洗 60 分鐘（v8.9.2），有日期才算進不可排時段', () => {
    lib.applyMealCatalog(null);
    const d = plain(lib.MEAL_DEFAULTS);
    assert.deepEqual([d.breakfast.min, d.lunch.min, d.dinner.min, d.wash.min], [30, 40, 30, 60]);
    assert.equal(lib.mealSettingsError(d), '');
    assert.deepEqual(meals(lib.busyBlocksOn([], '')), []);
    const m = meals(lib.busyBlocksOn([], D));
    assert.deepEqual(m.map(x => x[0]), ['breakfast', 'lunch', 'dinner', 'wash']);
    assert.deepEqual(m.map(x => x[2] - x[1]), [30, 40, 30, 60]);
    assert.deepEqual(m[1], ['lunch', at(d.lunch.start), at(d.lunch.start) + 40]);
});

test('排任務和用餐重疊就擋，剛好接在前後可以', () => {
    lib.applyMealCatalog(null);
    const { lunch } = plain(lib.MEAL_DEFAULTS);
    const s = at(lunch.start);
    const hm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    assert.match(lib.scheduleError([], D, hm(s - 15), 30), /午餐.*用餐時間/);
    assert.match(lib.scheduleError([], D, hm(s + 10), 10), /午餐/);
    assert.equal(lib.scheduleError([], D, hm(s - 30), 30), '');
    assert.equal(lib.scheduleError([], D, hm(s + 40), 30), '');
});

test('設定檢查：三餐不能互相重疊、不能進睡眠時段、長度 5–240', () => {
    const base = plain(lib.MEAL_DEFAULTS);
    assert.match(lib.mealSettingsError({ ...base, lunch: { start: '07:45', min: 40 } }), /早餐和午餐重疊/);
    assert.match(lib.mealSettingsError({ ...base, breakfast: { start: '05:40', min: 30 } }), /睡眠時段/);
    assert.match(lib.mealSettingsError({ ...base, dinner: { start: '22:00', min: 90 } }), /睡眠時段/);
    assert.match(lib.mealSettingsError({ ...base, lunch: { start: '12:00', min: 0 } }), /5–240/);
    assert.equal(lib.mealSettingsError({ ...base, lunch: { start: '13:00', min: 60 } }), '');
});

test('和課表撞到：那天這一餐順延到下課後，後面的餐也不會和它重疊；排不下就略過', () => {
    const cfg = { breakfast: { start: '07:30', min: 30 }, lunch: { start: '12:00', min: 40 }, dinner: { start: '18:00', min: 90 }, wash: { start: '21:00', min: 60 }, v: 2 };
    const course = { start: at('10:10'), end: at('12:20'), kind: 'fixed' };
    const sleep = [{ start: 0, end: 360 }, { start: 1380, end: 1440 }];
    assert.deepEqual(meals(lib.mealBlocksAround([...sleep, course], cfg)),
        [['breakfast', 450, 480], ['lunch', at('12:20'), at('13:00')], ['dinner', 1080, 1170], ['wash', 1260, 1320]]);
    const late = { start: at('17:30'), end: at('22:00'), kind: 'fixed' };
    assert.deepEqual(meals(lib.mealBlocksAround([...sleep, late], cfg)).map(x => x[0]), ['breakfast', 'lunch', 'wash']);   // 晚餐排不下略過，盥洗 22:00 剛好
    const tight = { breakfast: { start: '07:30', min: 30 }, lunch: { start: '07:50', min: 40 }, dinner: { start: '18:00', min: 90 } };
    assert.deepEqual(meals(lib.mealBlocksAround(sleep, tight)).slice(0, 2), [['breakfast', 450, 480], ['lunch', 480, 520]]);
});

test('saveMealSettings：存進 catalog.meals.cur（會同步）、立即套用；不合法不存', () => {
    const app = makeApp(lib, []);
    const next = { breakfast: { start: '08:00', min: 20 }, lunch: { start: '12:30', min: 45 }, dinner: { start: '19:00', min: 60 } };
    assert.equal(app.saveMealSettings(next), '');
    assert.deepEqual(plain(app.catalog.meals.cur.lunch), { start: '12:30', min: 45 });
    assert.ok(Number.isFinite(app.catalog.meals.cur.at));
    assert.deepEqual(meals(lib.busyBlocksOn([], D))[1], ['lunch', 750, 795]);
    assert.match(app.saveMealSettings({ ...next, dinner: { start: '12:40', min: 30 } }), /重疊/);
    assert.deepEqual(plain(app.catalog.meals.cur.dinner), { start: '19:00', min: 60 });
    // 同步合併：at 較晚的設定為準
    const merged = lib.mergeCatalog(app.catalog, { meals: { cur: { ...plain(lib.MEAL_DEFAULTS), at: app.catalog.meals.cur.at + 5 } } }, Date.now());
    lib.applyMealCatalog(merged);
    assert.deepEqual(meals(lib.busyBlocksOn([], D))[0][1], at(plain(lib.MEAL_DEFAULTS).breakfast.start));
    lib.applyMealCatalog(null);
});

test('拖曳落點在用餐時間 → 從吃完開始；被推的任務也跳過用餐', () => {
    lib.applyMealCatalog(null);
    const t = (id, time) => ({ id, title: id, date: D, time, estimatedTime: '30min', blocks: 2, category: 'career', tags: [], completed: false });
    const app = makeApp(lib, [t('a', '11:30'), t('x', '09:00')]);
    const lunch = at(plain(lib.MEAL_DEFAULTS).lunch.start);
    app.dropReschedule(app.tasks[1], D, '09:00', { prevId: null, fallback: '11:20' });
    const tm = Object.fromEntries(app.tasks.map(x => [x.id, at(x.time)]));
    assert.equal(tm.x, at('11:20'));
    assert.ok(tm.a >= lunch + 40, `a 應在午餐後，實際 ${tm.a}`);
});

test('v8.9.2 只有名稱帶 🍽️／餐的日曆活動可以和三餐重疊；其他日曆活動、課表照樣順延；盥洗不和聚餐重疊', () => {
    lib.applyMealCatalog(null);
    const dinner = at(plain(lib.MEAL_DEFAULTS).dinner.start);
    const hm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const ev = (title, extra) => ({ id: title, title, date: D, time: hm(dinner - 30), estimatedTime: '30plus', blocks: 4, ...extra });
    const din = tasks => meals(lib.busyBlocksOn(tasks, D)).find(x => x[0] === 'dinner');
    assert.deepEqual(din([ev('實驗室聚餐', { gcal: { end: hm(dinner + 60) } })]), ['dinner', dinner, dinner + 30]);
    assert.deepEqual(din([ev('🍽️ 家人', { gcal: { end: hm(dinner + 60) } })]), ['dinner', dinner, dinner + 30]);
    assert.deepEqual(din([ev('讀書會', { gcal: { end: hm(dinner + 60) } })]), ['dinner', dinner + 60, dinner + 90]);
    assert.deepEqual(din([ev('📚 x', { course: { name: 'x', end: hm(dinner + 60) } })]), ['dinner', dinner + 60, dinner + 90]);
    assert.equal(lib.isMealEvent({ title: '早餐會', gcal: {} }), true);
    assert.equal(lib.isMealEvent({ title: '聚餐', course: {} }), false);
    // 盥洗（22:00）碰到聚餐 → 順延；排不下 23:00 就略過
    const party = { id: 'p', title: '尾牙餐會', date: D, time: '21:30', estimatedTime: '30plus', blocks: 4, gcal: { end: '22:30' } };
    assert.equal(meals(lib.busyBlocksOn([party], D)).find(x => x[0] === 'wash'), undefined);
});

test('v8.9.2 舊版存的晚餐 90 分（沒有 v）→ 30 分；新存的帶 v 照存', () => {
    const old = { ...plain(lib.MEAL_DEFAULTS), dinner: { start: '18:00', min: 90 } };
    assert.equal(plain(lib.normalizeMeals(old)).dinner.min, 30);
    assert.equal(plain(lib.normalizeMeals({ ...old, v: 2 })).dinner.min, 90);
    assert.equal(plain(lib.normalizeMeals({ breakfast: { start: '07:00', min: 30 } })).wash.start, '22:00');
});

test('v8.9.3 daysBetween：日期相差天數（跨月、跨年）', () => {
    assert.equal(lib.daysBetween('2026-12-17', '2026-12-18'), 1);
    assert.equal(lib.daysBetween('2026-12-30', '2027-01-02'), 3);
    assert.equal(lib.daysBetween('2026-12-17', '2026-12-10'), -7);
});
