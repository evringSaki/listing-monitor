'use strict';

/**
 * 单元测试：覆盖本次代码审查修复的缺陷
 *   node test/unit-test.js
 */

const assert = require('assert');

const { dedupeBySku, firstNum, normalizeSeckill } = require('../src/normalize');
const { extractReactData, parseActivity } = require('../src/parse');
const { chunkText } = require('../src/notify');
const { bjStampMinute } = require('../src/snapshot');
const { TAB_TODAY } = require('../src/config');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (e) {
    console.error(`  FAIL ${name}\n       ${e.message}`);
    process.exitCode = 1;
  }
}

// ── normalize ────────────────────────────────────────────────

test('soldPercent：0% 是合法值，不能被 || 吞成 null', () => {
  const item = {
    itemIdentityId: '100000000001',
    productResult: {
      skuId: '100000000001',
      name: '已售 0% 的商品',
      promotionStatus: '1',
      canSell: 'Y',
      productProcess: 0,
      productExtInfo: { skuStockInfo: { soldRate: null, remainNum: 100 }, skuPriceInfo: { price: 1 } },
    },
  };
  const r = normalizeSeckill(item, TAB_TODAY, {});
  assert.strictEqual(r.stock.soldPercent, 0, `应为 0，实际 ${r.stock.soldPercent}`);
});

test('limitCount 与 totalStock 语义分开，不再互相兜底成同一个值', () => {
  const item = {
    itemIdentityId: '100000000002',
    productResult: {
      skuId: '100000000002',
      name: '限购 2 件 / 总库存 500',
      pomotionStock: 500,
      productExtInfo: { skuStockInfo: { limitCount: 2 }, skuPriceInfo: { price: 9.9 } },
    },
  };
  const r = normalizeSeckill(item, TAB_TODAY, {});
  assert.strictEqual(r.stock.limitCount, 2, '限购件数应为 2');
  assert.strictEqual(r.stock.totalStock, 500, '总量应为 500');
});

test('dedupeBySku：不修改调用方传入的对象', () => {
  const a = { sku: 's1', name: 'A', source: 'ssr_h5_feed', sources: ['ssr_h5_feed'], price: null };
  const b = { sku: 's1', name: 'A', source: 'ssr_app', sources: ['ssr_app'], price: 1 };
  const beforeA = JSON.stringify(a);
  const beforeB = JSON.stringify(b);

  const out = dedupeBySku([a, b], ['ssr_app']);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].price, 1, '应补齐价格');
  assert.ok(out[0].sources.includes('ssr_h5_feed'), '应合并来源');
  assert.strictEqual(JSON.stringify(a), beforeA, '入参 a 被污染了');
  assert.strictEqual(JSON.stringify(b), beforeB, '入参 b 被污染了');
});

// ── parse ────────────────────────────────────────────────────

test('extractReactData：顶层是数组也能解析', () => {
  const html = '<script>window.__react_data__ = [{"a":1},{"b":2}]</script>';
  const data = extractReactData(html);
  assert.ok(Array.isArray(data), '应解析成数组');
  assert.strictEqual(data.length, 2);
});

test('extractReactData：字符串里含 } 不会提前截断', () => {
  const html = 'window.__react_data__ = {"k":"a}b{c","n":1}';
  const data = extractReactData(html);
  assert.strictEqual(data.k, 'a}b{c');
  assert.strictEqual(data.n, 1);
});

test('parseActivity：缺少 activityData 时明确报错而不是静默返回 0 条', () => {
  const r = parseActivity('window.__react_data__ = {"foo":1}');
  assert.strictEqual(r.ok, false);
  assert.ok(r.error.includes('activityData'), r.error);
});

// ── notify ───────────────────────────────────────────────────

test('chunkText：limit 非法（0/负数）不会死循环', () => {
  const parts = chunkText('abcdef', 0);
  assert.ok(parts.length >= 1, '至少返回一块');
  assert.strictEqual(parts.join(''), 'abcdef');
});

test('chunkText：空文本返回空数组，不发空消息', () => {
  assert.deepStrictEqual(chunkText('', 100), []);
  assert.deepStrictEqual(chunkText(null, 100), []);
});

// ── snapshot ─────────────────────────────────────────────────

test('时间戳：小时补零，不出现「2026-03-03 6:38」', () => {
  const st = bjStampMinute(new Date('2026-03-02T22:38:00Z')); // 北京 03-03 06:38
  assert.ok(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(st.short), st.short);
  assert.strictEqual(st.short, st.text, 'short 应与 text 一致');
});

console.log(`\n${passed} 项通过`);
