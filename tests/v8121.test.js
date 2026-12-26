// v8.12.1 存摺可自訂用掉幾分鐘（outMin）
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./load-app');

const lib = loadApp();
const plain = x => JSON.parse(JSON.stringify(x));
const bank = reward => plain(lib.computeRewardState(reward, '2099-01-05').bank);
const total = reward => lib.rewardBankTotal(lib.computeRewardState(reward, '2099-01-05'));

test('用掉任意分鐘數：從小筆的開始扣，扣到一半的留下剩餘', () => {
    assert.deepEqual(bank({ d_A: { in5: 2, in10: 1, outMin: 7 } }), [3, 10]);
    assert.deepEqual(bank({ d_A: { in5: 2, in10: 1, outMin: 20 } }), []);
    assert.equal(total({ d_A: { in5: 1, in10: 1, outMin: 1 } }), 14);
});

test('和舊版的 out5／out10、舊整包存摺、別台裝置一起加總', () => {
    assert.equal(total({ state: { bank: [5, 10] }, d_A: { in10: 1, out5: 1, outMin: 4 }, d_B: { in5: 1, outMin: 3 } }), 18);
});

test('兩台同時用超過餘額：存摺不會變成負的', () => {
    assert.equal(total({ d_A: { in5: 1, outMin: 4 }, d_B: { outMin: 4 } }), 0);
});
