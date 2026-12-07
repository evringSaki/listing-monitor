'use strict';

/**
 * 播报与差异的回归测试（不联网、不写真实基线）
 *   node test/report-test.js
 *
 * 核心约定：
 *   - 默认 mode=new：只有「新商品上架」才算需要推送
 *   - 剩余件数 / 总量 / 预约人数 变化一律不算变动（避免每 5 分钟刷屏）
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const { snapshotOf, diffSnapshot, readBaseline, writeSnapshot } = require('../src/snapshot');
const { buildReportText, runPush } = require('../src/report');
const LABELS = require('../src/labels');

const latest = path.join(__dirname, '..', 'data', 'listing-latest.json');
const real = JSON.parse(fs.readFileSync(latest, 'utf8'));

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

function clone(o) {
  return JSON.parse(JSON.stringify(o));
}

const base = clone(real);
const baseSnap = snapshotOf(base);

function single(product) {
  return snapshotOf({ products: [product], audit: { complete: true } });
}

const EMPTY_SNAP = snapshotOf({ products: [], audit: { complete: true } });

const GRAIN = {
  sku: '000000000000',
  name: '示例商品甲',
  price: 9.9,
  listPrice: 59,
  saleStatus: 'upcoming',
  saleStatusText: '20:00开抢',
  saleTime: { start: '2026-03-02 20:00', startTs: null },
  stock: { status: 'upcoming', statusText: '未开抢', remainNum: null, totalStock: 200, bookingCount: 350 },
};

const FOOD = {
  sku: '000000000001',
  name: '示例商品乙',
  price: 39,
  listPrice: 59,
  saleStatus: 'on_sale',
  saleStatusText: '抢购中',
  saleTime: { start: '2026-02-10 16:30', startTs: null },
  stock: { status: 'on_sale', statusText: '仅剩5件', remainNum: 5, totalStock: 20, bookingCount: 30 },
};

test('snapshot 条目数 = 商品数，字段齐全', () => {
  assert.strictEqual(baseSnap.count, base.products.length);
  const it = baseSnap.items[base.products[0].sku];
  for (const k of ['sku', 'name', 'price', 'status', 'start', 'remainNum', 'totalStock', 'bookingCount']) {
    assert.ok(k in it, `缺少字段 ${k}`);
  }
});

test('首轮：全部计为新增，标记 first', () => {
  const d = diffSnapshot(null, baseSnap);
  assert.strictEqual(d.first, true);
  assert.strictEqual(d.added.length, base.products.length);
});

test('无变化：三个集合都为空，不推送', () => {
  const d = diffSnapshot(baseSnap, snapshotOf(clone(base)));
  assert.strictEqual(d.added.length + d.removed.length + d.changed.length, 0);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-x-'));
  writeSnapshot(dir, baseSnap, { updateBaseline: true });   // 必须先有基线，否则算首轮
  const r = runPush({ outDir: dir, payload: clone(base) });
  assert.strictEqual(r.diff.first, false);
  assert.strictEqual(r.shouldNotify, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('预约人数 / 剩余件数 / 总量变化：不算变动、不推送', () => {
  const next = clone(base);
  next.products[0].stock.bookingCount += 58;      // 预约涨了
  next.products[0].stock.remainNum -= 3;          // 剩的少了
  next.products[0].stock.totalStock += 0;
  const d = diffSnapshot(baseSnap, snapshotOf(next));
  assert.strictEqual(d.changed.length, 0, `不该有变动，实际 ${d.changed.length}`);
  assert.strictEqual(d.added.length, 0);
  assert.strictEqual(d.removed.length, 0);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-x-'));
  writeSnapshot(dir, baseSnap, { updateBaseline: true });
  const r = runPush({ outDir: dir, payload: next });
  assert.strictEqual(r.shouldNotify, false, '库存/预约变化不应触发推送');
  assert.ok(r.text.includes('（本轮无上新）'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('价格变化：算变动，但 new 模式不推送；change 模式推送', () => {
  const next = clone(base);
  next.products[0].price = Number(next.products[0].price) - 5;
  const curr = snapshotOf(next);
  const d = diffSnapshot(baseSnap, curr);
  assert.strictEqual(d.changed.length, 1);
  assert.ok(d.changed[0].fields.some((f) => f.key === 'price'));

  // 每次都要用干净基线，因为 runPush 会更新基线
  const dirNew = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-x-'));
  writeSnapshot(dirNew, baseSnap, { updateBaseline: true });
  assert.strictEqual(runPush({ outDir: dirNew, payload: next, mode: 'new' }).shouldNotify, false);

  const dirChange = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-x-'));
  writeSnapshot(dirChange, baseSnap, { updateBaseline: true });
  assert.strictEqual(runPush({ outDir: dirChange, payload: next, mode: 'change' }).shouldNotify, true);

  fs.rmSync(dirNew, { recursive: true, force: true });
  fs.rmSync(dirChange, { recursive: true, force: true });
});

test('新增 1 条：new 模式推送，播报出现「🆕 上新」', () => {
  const next = clone(base);
  next.products.push(clone(FOOD));
  next.products[next.products.length - 1].sku = '100000000001';
  next.products[next.products.length - 1].name = '测试新上架商品';

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-x-'));
  writeSnapshot(dir, baseSnap, { updateBaseline: true });
  const r = runPush({ outDir: dir, payload: next });
  assert.strictEqual(r.diff.added.length, 1);
  assert.strictEqual(r.shouldNotify, true);
  assert.ok(r.text.startsWith(`${LABELS.SUBJECT} 商品上新`), `标题不对：${r.text.split('\n')[0]}`);
  assert.ok(r.text.includes('本次上新：1 件'));
  assert.ok(r.text.includes('🆕 上新 · 1 件'));
  assert.ok(r.text.includes('100000000001 测试新上架商品'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('下架需连续两轮确认：单轮消失不算下架、不推送', () => {
  const next = clone(base);
  const gone = next.products.pop();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-x-'));
  writeSnapshot(dir, baseSnap, { updateBaseline: true });

  // 第 1 轮：商品消失，但只是暂时不可见（分页没抓到）
  const r1 = runPush({ outDir: dir, payload: next });
  assert.strictEqual(r1.diff.removed.length, 0, '单轮消失不该算下架');
  assert.strictEqual(r1.pendingRemoval, 1);
  assert.strictEqual(r1.shouldNotify, false);

  // 第 2 轮：仍缺失 → 确认下架
  const r2 = runPush({ outDir: dir, payload: next });
  assert.strictEqual(r2.diff.removed.length, 1, '连续两轮缺失才算下架');
  assert.strictEqual(r2.diff.removed[0].sku, gone.sku);
  assert.strictEqual(r2.shouldNotify, false);
  assert.ok(!r2.text.includes('🚫 下架'), 'new 模式不该出现下架段');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('抖动抑制：商品消失一轮又回来，不重复推送', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-x-'));
  const withExtra = clone(base);
  const extra = clone(FOOD);
  extra.sku = '1000000000FF';
  extra.name = '抖动测试商品';
  withExtra.products.push(extra);

  writeSnapshot(dir, baseSnap, { updateBaseline: true });

  // 第 1 轮：新增 1 件 → 推送
  const r1 = runPush({ outDir: dir, payload: withExtra });
  assert.strictEqual(r1.diff.added.length, 1);
  assert.strictEqual(r1.shouldNotify, true);

  // 第 2 轮：这件商品没抓到（抖动）→ 不算下架
  const r2 = runPush({ outDir: dir, payload: clone(base) });
  assert.strictEqual(r2.diff.removed.length, 0, '抖动消失不算下架');

  // 第 3 轮：又出现了 → 因为基线里还留着，不该再当成新增
  const r3 = runPush({ outDir: dir, payload: withExtra });
  assert.strictEqual(r3.diff.added.length, 0, '抖动回来后不该判成新增');
  assert.strictEqual(r3.shouldNotify, false, '不该重复推送');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('推送台账：冷却期内同一 SKU 不会被重复推送', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-x-'));
  writeSnapshot(dir, baseSnap, { updateBaseline: true });

  const withExtra = clone(base);
  const extra = clone(FOOD);
  extra.sku = '1000000000EE';
  extra.name = '台账测试商品';
  withExtra.products.push(extra);

  const r1 = runPush({ outDir: dir, payload: withExtra });
  assert.strictEqual(r1.shouldNotify, true);

  // 连续两轮都缺失 → 确认下架、从基线移除
  runPush({ outDir: dir, payload: clone(base) });
  runPush({ outDir: dir, payload: clone(base) });

  // 再次出现：基线里已没有，会被判成新增，但台账在冷却期内应当抑制
  const r4 = runPush({ outDir: dir, payload: withExtra });
  assert.strictEqual(r4.diff.added.length, 1, '基线已移除，应判为新增');
  assert.strictEqual(r4.suppressed, 1, '应被台账抑制');
  assert.strictEqual(r4.shouldNotify, false, '冷却期内不该重复推送');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('首轮播报：只确认通道，不刷屏列商品', () => {
  const curr = single(GRAIN);
  const text = buildReportText({ prev: null, curr, diff: diffSnapshot(null, curr) });
  assert.ok(text.includes(`${LABELS.SUBJECT} 监控已启动`), text);
  assert.ok(text.includes('当前商品数：1'));
  assert.ok(text.includes('只在新商品上架时推送') || text.includes('之后只在有新商品上架时推送'), text);
  assert.ok(!text.includes('¥'), '首轮不该列商品行');
});

test('预告行格式：今天 HH:MM 开抢 + 活动件数/解锁人数', () => {
  const curr = single(GRAIN);
  // 显式传入「当天」，让文案不依赖运行时的真实日期（否则这个测试过几天就会失败）
  const text = buildReportText({
    prev: EMPTY_SNAP,
    curr,
    diff: diffSnapshot(EMPTY_SNAP, curr),
    mode: 'new',
    now: new Date('2026-03-02T12:00:00Z'), // 北京时间 2026-03-02 20:00
  });
  // 顺序：活动件数（totalStock=200）在前，解锁人数（bookingCount=350）在后
  assert.ok(
    text.includes('- 000000000000 示例商品甲 ¥9.9（原价 ¥59） · ⏰ 预告（今天 20:00 开抢） 200/350'),
    `预告行不匹配：\n${text}`
  );
});

test('时间文案：非当天时显示月-日，不吞掉日期', () => {
  const curr = single(GRAIN);
  const text = buildReportText({
    prev: EMPTY_SNAP,
    curr,
    diff: diffSnapshot(EMPTY_SNAP, curr),
    mode: 'new',
    now: new Date('2026-03-05T12:00:00Z'), // 北京时间 03-05
  });
  assert.ok(text.includes('⏰ 预告（03-02 20:00 开抢）'), text);
});

test('抢购中行格式：剩余/总量', () => {
  const curr = single(FOOD);
  const text = buildReportText({
    prev: EMPTY_SNAP,
    curr,
    diff: diffSnapshot(EMPTY_SNAP, curr),
    mode: 'new',
  });
  assert.ok(
    text.includes('- 000000000001 示例商品乙 ¥39（原价 ¥59） · 💡 抢购中 5/20'),
    `抢购行不匹配：\n${text}`
  );
});

test('降级采样：不更新基线、不判下架', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-x-'));
  writeSnapshot(dir, baseSnap, { updateBaseline: true });

  const partial = clone(base);
  partial.products = partial.products.slice(0, 16);
  partial.audit = { complete: false };
  const r = runPush({ outDir: dir, payload: partial });

  assert.strictEqual(r.degraded, true);
  // 单轮缩水不判下架（下架要连续两轮确认），因此 removed 为空
  assert.strictEqual(r.diff.removed.length, 0);
  assert.ok(r.pendingRemoval > 0, '应记为待确认下架');
  assert.strictEqual(readBaseline(dir).count, baseSnap.count, '降级轮不应覆盖基线');
  assert.ok(r.text.includes('已跳过「下架」判定'));
  assert.strictEqual(r.shouldNotify, false, '降级但无上新时不该推送');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('完整轮：更新基线并落盘 latest.txt', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-x-'));
  writeSnapshot(dir, baseSnap, { updateBaseline: true });
  const next = clone(base);
  next.products.push(clone(FOOD));
  next.products[next.products.length - 1].sku = '100000000002';
  next.products[next.products.length - 1].name = '新上架二号';

  const r = runPush({ outDir: dir, payload: next });
  assert.strictEqual(r.degraded, false);
  assert.strictEqual(readBaseline(dir).count, baseSnap.count + 1);
  const txt = fs.readFileSync(path.join(dir, 'push', 'latest.txt'), 'utf8');
  assert.ok(txt.includes('🆕 上新 · 1 件'), txt);
  assert.ok(txt.includes('新上架二号'));

  fs.rmSync(dir, { recursive: true, force: true });
});

test('feed.jsonl 记录 mode / notify，便于回溯', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-x-'));
  writeSnapshot(dir, baseSnap, { updateBaseline: true });
  const next = clone(base);
  next.products.push(clone(GRAIN));
  next.products[next.products.length - 1].sku = '100000000003';
  runPush({ outDir: dir, payload: next });
  const line = JSON.parse(fs.readFileSync(path.join(dir, 'push', 'feed.jsonl'), 'utf8').trim().split('\n').pop());
  assert.strictEqual(line.mode, 'new');
  assert.strictEqual(line.notify, true);
  assert.strictEqual(line.added, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('连续降级超过容忍轮数：自动重建基线，恢复上新检测', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-x-'));
  writeSnapshot(dir, baseSnap, { updateBaseline: true }); // 29 条完整基线

  // 之后每轮都只有 16 条（模拟换到云服务器 IP）
  const partial = clone(base);
  partial.products = partial.products.slice(0, 16);
  partial.audit = { complete: false };

  // 前 3 轮：仍视为降级，不动基线
  for (let i = 1; i <= 3; i++) {
    const r = runPush({ outDir: dir, payload: partial });
    assert.strictEqual(r.degraded, true, `第 ${i} 轮应判为降级`);
    assert.strictEqual(readBaseline(dir).count, baseSnap.count, `第 ${i} 轮不该改基线`);
  }

  // 第 4 轮：接受当前可见范围，重建基线
  const r4 = runPush({ outDir: dir, payload: partial });
  assert.strictEqual(r4.degraded, false, '连续 4 轮后应接受现状');
  assert.strictEqual(r4.acceptedShrink, true);
  assert.strictEqual(readBaseline(dir).count, 16, '应按当前可见范围重建基线');
  assert.ok(r4.text.includes('重建基线'), r4.text);

  // 第 5 轮：出现一个新商品 → 必须能正常推送（这是修复前永远做不到的）
  const next = clone(partial);
  next.products.push(clone(FOOD));
  next.products[next.products.length - 1].sku = '100000000009';
  next.products[next.products.length - 1].name = '云端可见的新商品';
  const r5 = runPush({ outDir: dir, payload: next });
  assert.strictEqual(r5.diff.added.length, 1, '重建基线后应能识别新增');
  assert.strictEqual(r5.shouldNotify, true, '重建基线后应能推送上新');

  fs.rmSync(dir, { recursive: true, force: true });
});

console.log(`\n${passed} 项通过`);
