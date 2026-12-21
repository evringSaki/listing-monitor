'use strict';

/**
 * 播报生成
 *
 * 输出形如：
 *   商品更新
 *   - 时间：2026-03-02 20:06
 *   - 当前商品数：29（上轮 29）
 *   - 变更：新增 3（💡 抢购中 1 · ⏰ 预告 2） / 下架 0 / 变动 0
 *
 *   💡 抢购中 · 1 件
 *   - 000000000001 示例商品乙 ¥39（原价 ¥59） · 💡 抢购中 5/20
 *
 *   ⏰ 预告 · 2 件
 *   - 000000000000 示例商品甲 ¥9.9（原价 ¥59） · ⏰ 预告（今天 20:00 开抢） 200/350
 */

const fs = require('fs');
const path = require('path');
const { STATUS_LABEL, bjStampMinute, snapshotOf, diffSnapshot, readBaseline, writeSnapshot, baselinePath } = require('./snapshot');
const LABELS = require('./labels');

const HEADER = LABELS.NOTIFY_TITLE;

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** '2026-03-02 20:00' -> { d:'2026-03-02', hm:'20:00' } */
function splitSale(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return null;
  return { d: `${m[1]}-${m[2]}-${m[3]}`, hm: `${m[4]}:${m[5]}` };
}

function dayDiff(d, today) {
  const a = Date.parse(`${d}T00:00:00Z`);
  const b = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((a - b) / 86400000);
}

function saleWord(s, today) {
  const sp = splitSale(s);
  if (!sp) return '';
  // 显式传入「今天」，避免函数隐式依赖真实时钟：
  // 否则历史回放 / 单元测试用固定日期时，会算成「11-06」而不是「今天」。
  const now = today || bjStampMinute().date;
  const diff = dayDiff(sp.d, now);
  if (diff === 0) return `今天 ${sp.hm}`;
  if (diff === 1) return `明天 ${sp.hm}`;
  if (diff === -1) return `昨天 ${sp.hm}`;
  if (diff === null) return `${sp.d} ${sp.hm}`;
  return `${sp.d.slice(5)} ${sp.hm}`;
}

function money(v) {
  return v === null || v === undefined ? '?' : `¥${v}`;
}

function priceText(it) {
  const p = money(it.price);
  if (it.listPrice !== null && it.listPrice !== undefined && it.listPrice !== it.price) {
    return `${p}（原价 ¥${it.listPrice}）`;
  }
  return p;
}

function statusTail(it, today) {
  if (it.status === 'on_sale') {
    const head = '💡 抢购中';
    // 剩余/总量，形如 8/20，和预告行的 预约/总量 保持同一种写法
    if (it.remainNum !== null && it.remainNum !== undefined && it.totalStock !== null && it.totalStock !== undefined) {
      return `${head} ${it.remainNum}/${it.totalStock}`;
    }
    if (it.remainNum !== null && it.remainNum !== undefined) return `${head} 仅剩${it.remainNum}件`;
    if (it.soldPercent !== null && it.soldPercent !== undefined) return `${head} 已售${it.soldPercent}%`;
    return head;
  }

  if (it.status === 'upcoming') {
    const when = saleWord(it.start, today);
    const head = when ? `⏰ 预告（${when} 开抢）` : '⏰ 预告';
    // 活动件数/解锁人数，形如 100/417（活动件数在前，解锁人数在后）
    if (it.bookingCount !== null && it.bookingCount !== undefined && it.totalStock !== null && it.totalStock !== undefined) {
      return `${head} ${it.totalStock}/${it.bookingCount}`;
    }
    if (it.totalStock !== null && it.totalStock !== undefined) return `${head} 总量${it.totalStock}`;
    if (it.bookingCount) return `${head} 预约${it.bookingCount}`;
    return head;
  }

  if (it.status === 'sold_out') {
    return `🚫 已售罄${it.totalStock !== null && it.totalStock !== undefined ? ` 总量${it.totalStock}` : ''}`;
  }
  if (it.status === 'ended') return '⌛ 已结束';
  return `❔ ${it.statusText || STATUS_LABEL[it.status] || '未知'}`;
}

function itemLine(it, today) {
  return `- ${it.sku} ${it.name} ${priceText(it)} · ${statusTail(it, today)}`;
}

function changedLine(it) {
  const desc = (it.fields || []).map((f) => f.text).join(' · ');
  return `- ${it.sku} ${it.name} · ${desc}`;
}

function removedLine(it) {
  return `- ${it.sku} ${it.name} ${priceText(it)}`;
}

function section(title, lines) {
  if (!lines.length) return '';
  return `${title} · ${lines.length} 件\n${lines.join('\n')}`;
}

function groupByStatus(list) {
  const onSale = [];
  const upcoming = [];
  const other = [];
  for (const it of list) {
    if (it.status === 'on_sale') onSale.push(it);
    else if (it.status === 'upcoming') upcoming.push(it);
    else other.push(it);
  }
  // 抢购中：剩余少的排前面（更紧迫）；预告：按开抢时间升序
  onSale.sort((a, b) => (a.remainNum === null ? 1e9 : a.remainNum) - (b.remainNum === null ? 1e9 : b.remainNum));
  upcoming.sort((a, b) => {
    const ta = a.startTs || (splitSale(a.start) ? Date.parse(`${splitSale(a.start).d}T${splitSale(a.start).hm}:00+08:00`) : 0);
    const tb = b.startTs || (splitSale(b.start) ? Date.parse(`${splitSale(b.start).d}T${splitSale(b.start).hm}:00+08:00`) : 0);
    return (ta || 0) - (tb || 0);
  });
  return { onSale, upcoming, other };
}

function countByStatus(list) {
  let onSale = 0;
  let upcoming = 0;
  for (const it of list) {
    if (it.status === 'on_sale') onSale++;
    else if (it.status === 'upcoming') upcoming++;
  }
  return { onSale, upcoming, other: list.length - onSale - upcoming };
}

/**
 * 生成播报文本
 * @param {object} p
 * @param {object|null} p.prev  上一轮快照
 * @param {object} p.curr       本轮快照
 * @param {object} p.diff       diffSnapshot 结果
 * @param {boolean} p.degraded  本轮是否降级采样（未拿到登录态）
 */
function buildReportText({ prev, curr, diff, degraded, degradeStreak = 0, acceptedShrink = false, suppressedCount = 0, expectedTotal, now, mode = 'new' }) {
  const st = bjStampMinute(now);
  const today = st.date; // 显式传给下层，避免任何隐式时钟依赖
  const prevCount = prev ? prev.count : null;
  const onlyNew = mode !== 'change' && mode !== 'always';
  const head = [];
  const blocks = [];

  head.push(diff.first ? `${LABELS.SUBJECT} 监控已启动` : (onlyNew ? `${LABELS.SUBJECT} 商品上新` : HEADER));
  head.push(`- 时间：${st.short}`);
  head.push(`- 当前商品数：${curr.count}${prevCount === null ? '（首轮基线）' : `（上轮 ${prevCount}）`}`);

  if (diff.first) {
    head.push('- 规则：已建立基线，之后只在有新商品上架时推送');
  } else if (onlyNew) {
    const a = countByStatus(diff.added);
    head.push(
      `- 本次上新：${diff.added.length} 件` +
      (diff.added.length ? `（💡 抢购中 ${a.onSale} · ⏰ 预告 ${a.upcoming}${a.other ? ` · 其他 ${a.other}` : ''}）` : '')
    );
    if (suppressedCount > 0) {
      head.push(`- 已跳过 ${suppressedCount} 件重复出现（此前推送过，冷却期内不重复推送）`);
    }
  } else {
    const a = countByStatus(diff.added);
    const removedCount = degraded ? 0 : diff.removed.length;
    const hidden = degraded ? diff.removed.length : 0;
    head.push(
      `- 变更：新增 ${diff.added.length}（💡 抢购中 ${a.onSale} · ⏰ 预告 ${a.upcoming}${a.other ? ` · 其他 ${a.other}` : ''}）` +
      ` / 下架 ${removedCount} / 变动 ${diff.changed.length}` +
      (hidden ? `（另有 ${hidden} 条本轮不可见）` : '')
    );
  }

  if (expectedTotal && curr.count !== expectedTotal) {
    head.push(`- 覆盖：${curr.count}/${expectedTotal}${curr.complete ? '' : '（本轮不完整）'}`);
  }
  if (degraded) {
    head.push(`- ⚠ 本轮可见商品减少（连续第 ${degradeStreak} 轮），已跳过「下架」判定（暂不更新基线）`);
  }
  if (acceptedShrink) {
    head.push(`- ℹ 连续 ${DEGRADE_TOLERATE_ROUNDS + 1} 轮可见范围都更小，已按当前可见范围重建基线，后续恢复正常上新检测`);
  }

  // 首轮：只确认通道，不刷屏（全量清单看 CSV）
  if (diff.first) {
    if (!diff.added.length) blocks.push('（本轮没有任何商品，检查采集是否成功）');
  } else if (onlyNew) {
    // 只推上新：库存、预约人数、价格波动一律不打扰，商品行里仍然展示当前值
    if (diff.added.length) {
      const g = groupByStatus(diff.added);
      const lines = [
        ...g.onSale.map((it) => itemLine(it, today)),
        ...g.upcoming.map((it) => itemLine(it, today)),
        ...g.other.map((it) => itemLine(it, today)),
      ];
      blocks.push(section('🆕 上新', lines));
    } else {
      blocks.push(suppressedCount > 0
        ? `（本轮无真正上新；${suppressedCount} 件为重复出现，已忽略）`
        : '（本轮无上新）');
    }
  } else {
    if (diff.added.length) {
      const g = groupByStatus(diff.added);
      blocks.push(section('💡 抢购中', g.onSale.map((it) => itemLine(it, today))));
      blocks.push(section('⏰ 预告', g.upcoming.map((it) => itemLine(it, today))));
      blocks.push(section('❔ 其他', g.other.map((it) => itemLine(it, today))));
    }
    if (diff.changed.length) blocks.push(section('🔄 变动', diff.changed.map(changedLine)));
    if (!degraded && diff.removed.length) blocks.push(section('🚫 下架', diff.removed.map(removedLine)));
    if (!diff.added.length && !diff.changed.length && (degraded || !diff.removed.length)) {
      blocks.push(degraded ? '（本轮无可见变化）' : '（本轮无变化）');
    }
  }

  return [head.join('\n'), blocks.filter(Boolean).join('\n\n')].filter(Boolean).join('\n\n');
}

function writePush(outDir, text, extra = {}) {
  const dir = path.join(outDir, 'push');
  const st = bjStampMinute();
  const histDir = path.join(dir, 'history', st.date);
  fs.mkdirSync(histDir, { recursive: true });

  const latest = path.join(dir, 'latest.txt');
  const hist = path.join(histDir, `${st.hm}.txt`);
  const md = path.join(dir, 'latest.md');

  fs.writeFileSync(latest, text + '\n', 'utf8');
  fs.writeFileSync(hist, text + '\n', 'utf8');
  fs.writeFileSync(md, '```\n' + text + '\n```\n', 'utf8');

  const jsonl = path.join(dir, 'feed.jsonl');
  fs.appendFileSync(
    jsonl,
    JSON.stringify({
      time: st.text,
      channel: extra.channel || '',
      count: extra.count,
      prevCount: extra.prevCount,
      added: extra.added,
      suppressed: extra.suppressed || 0,
      removed: extra.removed,
      changed: extra.changed,
      degraded: !!extra.degraded,
      complete: !!extra.complete,
      mode: extra.mode || 'new',
      notify: !!extra.notify,
    }) + '\n',
    'utf8'
  );

  // 历史只留最近 3 天
  try {
    const base = path.join(dir, 'history');
    const days = fs.readdirSync(base).sort();
    for (const d of days.slice(0, Math.max(0, days.length - 3))) {
      fs.rmSync(path.join(base, d), { recursive: true, force: true });
    }
  } catch (e) {}

  let dashboard = '';
  try {
    const { buildDashboard, readRows } = require('./dashboard');
    dashboard = buildDashboard(outDir, { text, rows: readRows(jsonl, 24), intervalMin: extra.intervalMin || 5 });
  } catch (e) {}

  return { latest, hist, md, jsonl, dashboard };
}

/**
 * 连续降级的容忍轮数。
 *
 * 场景：先用住宅 IP 跑出 29 条基线（complete=true），之后换到云服务器只能拿 19 条
 * （complete=false）。此时 degraded 会一直为 true → 基线永不更新 →
 * 「新增」永远为空（19 条都在 29 条基线里）→ 永远收不到上新推送，
 * 同时每 30 分钟还要收一条降级提醒。
 *
 * 连续超过这么多轮仍拿不到完整结果，就认定「这就是当前环境的真实可见范围」，
 * 用当前结果重建基线，后续恢复正常的上新检测。
 */
const DEGRADE_TOLERATE_ROUNDS = 3;
const DEGRADE_STATE_FILE = 'degrade-state.json';

function readDegradeState(outDir) {
  try {
    const p = path.join(outDir, 'push', DEGRADE_STATE_FILE);
    const st = JSON.parse(fs.readFileSync(p, 'utf8'));
    return st && typeof st === 'object' ? st : {};
  } catch (e) {
    return {};
  }
}

function writeDegradeState(outDir, st) {
  try {
    const dir = path.join(outDir, 'push');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, DEGRADE_STATE_FILE), JSON.stringify(st), 'utf8');
  } catch (e) {}
}

/**
 * 下架确认轮数。
 *
 * 实测：活动页第二页（queryBabelFeeds）有时抓到有时抓不到，同一个商品会在
 * 「存在 → 消失 → 存在」之间来回抖动。如果消失一轮就立刻从基线删掉，
 * 下一轮回来就会被判成「新增」，于是同一个商品被反复推送。
 *
 * 只有连续缺失达到这个轮数，才真正判定为下架并从基线移除。
 */
const REMOVE_CONFIRM_ROUNDS = Math.max(1, Number(process.env.REMOVE_CONFIRM_ROUNDS || 2));

/** 同一 SKU 的推送冷却（分钟）：冷却期内即使再次判定为「新增」也不重复推 */
const NOTIFY_COOLDOWN_MIN = Math.max(0, Number(process.env.NOTIFY_COOLDOWN_MIN || 360));

const MISS_FILE = 'miss-state.json';
const NOTIFIED_FILE = 'notified.json';

function readJsonFile(outDir, name) {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(outDir, 'push', name), 'utf8'));
    return v && typeof v === 'object' ? v : {};
  } catch (e) {
    return {};
  }
}

function writeJsonFile(outDir, name, obj) {
  try {
    const dir = path.join(outDir, 'push');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), JSON.stringify(obj), 'utf8');
  } catch (e) {}
}

/**
 * 一轮完整的「采集结果 -> 播报」处理
 */
function runPush({ outDir, payload, channel = '', now, intervalMin = 5, mode = 'new' }) {
  const prev = readBaseline(outDir);
  const curr = snapshotOf(payload, { channel });

  // 与基线相比可见范围缩水（例如从住宅 IP 换到云端 IP）
  const shrinkDetected = !!(prev && prev.complete && !curr.complete);
  let degraded = shrinkDetected;
  let degradeStreak = 0;
  let acceptedShrink = false;

  if (shrinkDetected) {
    const st = readDegradeState(outDir);
    degradeStreak = (Number(st.streak) || 0) + 1;
    if (degradeStreak > DEGRADE_TOLERATE_ROUNDS) {
      // 连续多轮都这样：接受当前可见范围，重建基线，让上新检测重新生效
      degraded = false;
      acceptedShrink = true;
      writeDegradeState(outDir, { streak: 0, since: '', lastAccepted: new Date().toISOString() });
    } else {
      writeDegradeState(outDir, { streak: degradeStreak, since: st.since || new Date().toISOString() });
    }
  } else {
    const st = readDegradeState(outDir);
    if (st.streak) writeDegradeState(outDir, { streak: 0, since: '', lastAccepted: st.lastAccepted || '' });
    degradeStreak = 0;
  }

  const diff = diffSnapshot(prev, curr);

  // ── 机制一：下架确认（抑制 15↔20 抖动）────────────────────────────
  // 商品消失一轮不算下架，暂时保留在基线里；这样它下一轮回来时不会被判成「新增」。
  const miss = readJsonFile(outDir, MISS_FILE);
  const ghost = {};
  for (const [sku, old] of Object.entries((prev && prev.items) || {})) {
    if (curr.items[sku]) {
      delete miss[sku];
      continue;
    }
    miss[sku] = (Number(miss[sku]) || 0) + 1;
    if (miss[sku] < REMOVE_CONFIRM_ROUNDS) ghost[sku] = old;
    else delete miss[sku]; // 已确认下架，清掉计数，避免无限增长
  }
  const ghostSkus = new Set(Object.keys(ghost));
  if (ghostSkus.size) {
    // 未确认下架的商品不计入 removed
    diff.removed = diff.removed.filter((it) => !ghostSkus.has(it.sku));
  }
  writeJsonFile(outDir, MISS_FILE, miss);

  // ── 机制二：推送台账（冷却期内同一 SKU 不重复推）──────────────────
  const notified = readJsonFile(outDir, NOTIFIED_FILE);
  const cooldownMs = NOTIFY_COOLDOWN_MIN * 60 * 1000;
  const nowMs = Date.now();
  const freshAdded = [];
  const suppressedAdded = [];
  for (const it of diff.added) {
    const last = Date.parse(notified[it.sku] || '') || 0;
    if (cooldownMs > 0 && last && nowMs - last < cooldownMs) suppressedAdded.push(it);
    else freshAdded.push(it);
  }

  const text = buildReportText({
    prev,
    curr,
    diff: { ...diff, added: freshAdded },
    suppressedCount: suppressedAdded.length,
    degraded,
    degradeStreak,
    acceptedShrink,
    expectedTotal: payload.meta ? payload.meta.expectedTotal : null,
    now,
    mode,
  });

  const onlyNew = mode !== 'change' && mode !== 'always';
  const removedCount = degraded ? 0 : diff.removed.length;
  const shouldNotify =
    mode === 'always' ||
    diff.first ||
    (onlyNew
      ? freshAdded.length > 0
      : freshAdded.length + removedCount + diff.changed.length > 0);

  const shouldUpdateBaseline = !degraded;
  // 历史归档写本轮真实观测；基线写「合并了暂时不可见商品」的版本
  const snapFiles = writeSnapshot(outDir, curr, {
    updateBaseline: shouldUpdateBaseline && ghostSkus.size === 0,
  });
  if (shouldUpdateBaseline && ghostSkus.size) {
    const baselineSnap = {
      ...curr,
      items: { ...curr.items, ...ghost },
      count: Object.keys(curr.items).length + ghostSkus.size,
    };
    try {
      fs.writeFileSync(baselinePath(outDir), JSON.stringify(baselineSnap, null, 1), 'utf8');
    } catch (e) {}
  }

  if (shouldNotify) {
    for (const it of freshAdded) notified[it.sku] = new Date().toISOString();
    // 只保留 7 天的台账，避免文件无限增长
    const cut = nowMs - 7 * 86400e3;
    for (const [k, v] of Object.entries(notified)) {
      const t = Date.parse(v) || 0;
      if (!t || t < cut) delete notified[k];
    }
    writeJsonFile(outDir, NOTIFIED_FILE, notified);
  }

  const files = writePush(outDir, text, {
    count: curr.count,
    prevCount: prev ? prev.count : null,
    added: freshAdded.length,
    suppressed: suppressedAdded.length,
    removed: removedCount,
    changed: diff.changed.length,
    degraded,
    complete: curr.complete,
    channel: curr.channel,
    intervalMin,
    mode,
    notify: shouldNotify,
  });

  return {
    text, diff, snapFiles, files, curr, prev, degraded, degradeStreak, acceptedShrink,
    mode, shouldNotify,
    suppressed: suppressedAdded.length,
    pendingRemoval: ghostSkus.size,
  };
}

module.exports = { buildReportText, runPush, HEADER, saleWord, statusTail };
