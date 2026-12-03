#!/usr/bin/env node
/*
 * 全局一致性 / 数据审计 / 随机不变量测试。
 * 与 test-engine.js、test-timeline.js 互补：这里专门找旧会话留下的
 * 数据漂移、交叉引用错误、边界 NaN、资源负数和 HTML 构建问题。
 *
 * 运行：node test-global.js
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const E = require('./engine.js');
const T = require('./timeline-engine.js');

const ROOT = __dirname;
let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.log(`  ✗ ${name}`);
    console.log(`    ${err.message}`);
  }
}

function close(actual, expected, eps = 1e-9, msg = '') {
  assert.ok(Number.isFinite(actual), `${msg} not finite: ${actual}`);
  assert.ok(Math.abs(actual - expected) <= eps, `${msg} expected ${expected}, got ${actual}`);
}

function finiteNonNegative(value, msg) {
  assert.ok(Number.isFinite(value), `${msg} not finite: ${value}`);
  assert.ok(value >= -1e-9, `${msg} negative: ${value}`);
}

function allFinite(obj, prefix) {
  Object.entries(obj).forEach(([k, v]) => {
    assert.ok(Number.isFinite(v), `${prefix}.${k} not finite: ${v}`);
  });
}

/* deterministic LCG so failures are reproducible */
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
function randInt(r, min, max) {
  return min + Math.floor(r() * (max - min + 1));
}
function pick(r, arr) {
  return arr[Math.floor(r() * arr.length)];
}
function shuffle(r, arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

console.log('Global data / cross-reference tests');

test('TECHS 结构完整且成本为有限非负数', () => {
  assert.strictEqual(Object.keys(E.TECHS).length, 9);
  Object.entries(E.TECHS).forEach(([id, t]) => {
    assert.ok(t.name, `${id} name`);
    assert.ok(Number.isInteger(t.age) && t.age >= 1 && t.age <= 4, `${id} age`);
    Object.entries(t.cost || {}).forEach(([res, v]) => {
      assert.ok(Number.isFinite(v) && v >= 0, `${id}.${res} cost`);
    });
    if (t.res === 'carry') {
      finiteNonNegative(t.carryOther, `${id}.carryOther`);
      finiteNonNegative(t.carryFarm, `${id}.carryFarm`);
    } else {
      assert.ok(Number.isFinite(t.mult) && t.mult > 1, `${id} multiplier`);
    }
  });
});

test('TARGETS id 唯一，科技成本与 TECHS 完全一致', () => {
  const seen = new Set();
  E.TARGETS.forEach(t => {
    assert.ok(!seen.has(t.id), `duplicate TARGETS id ${t.id}`);
    seen.add(t.id);
    Object.entries(t.cost || {}).forEach(([k, v]) => assert.ok(Number.isFinite(v) && v >= 0, `${t.id}.${k}`));
  });
  Object.keys(E.TECHS).forEach(id => {
    const target = E.TARGETS.find(t => t.id === id);
    assert.ok(target, `missing TARGETS.${id}`);
    assert.deepStrictEqual(target.cost, E.TECHS[id].cost, `TARGETS.${id} cost drift`);
  });
});

test('UNITS/BUILDINGS 交叉引用有效', () => {
  E.UNITS.forEach(u => {
    assert.ok(E.BUILDINGS[u.building], `${u.id} building ${u.building}`);
    assert.ok(E.BUILDINGS[u.building].units.includes(u.id), `${u.id} missing from building`);
    assert.ok(u.age >= 1 && u.age <= 4, `${u.id} age`);
    assert.ok(Number.isFinite(u.time) && u.time > 0, `${u.id} time`);
    Object.entries(u.cost || {}).forEach(([k, v]) => assert.ok(Number.isFinite(v) && v >= 0, `${u.id}.${k}`));
  });
  Object.entries(E.BUILDINGS).forEach(([id, b]) => {
    b.units.forEach(unit => assert.ok(E.getUnit(unit), `${id}.${unit}`));
  });
});

test('TECHS 标准成本（旧会话数据审计）', () => {
  assert.deepStrictEqual(E.TECHS.gsm.cost, { f: 175, w: 75 }, '钻井采金法应为 175F/75W');
  assert.deepStrictEqual(E.TECHS.ssm.cost, { f: 175, w: 75 }, '钻井采石法应为 175F/75W');
  assert.deepStrictEqual(E.TARGETS.find(t => t.id === 'gsm').cost, { f: 175, w: 75 });
  assert.deepStrictEqual(E.TARGETS.find(t => t.id === 'ssm').cost, { f: 175, w: 75 });
});

test('建筑库关键数据（旧会话数据审计）', () => {
  const byId = id => T.DEFAULT_BUILDS.find(b => b.id === id);
  assert.strictEqual(T.DEFAULT_BUILDS.length, 38);
  assert.strictEqual(byId('siege').age, 'castle', '攻城武器厂应为城堡时代');
  assert.strictEqual(byId('market1').requires[0], 'mill1');
  assert.strictEqual(byId('castle1').age, 'castle');
  assert.strictEqual(byId('bombard').age, 'imperial');
  assert.strictEqual(byId('towncenter').special, true);
  assert.strictEqual(byId('guardTower').upgrade, true);
});

test('AGE_DEFS / 默认时间轴一致', () => {
  assert.deepStrictEqual(T.AGE_DEFS.feudal, { name: '封建时代', cost: { food: 500 }, time: 130 });
  assert.deepStrictEqual(T.AGE_DEFS.castle, { name: '城堡时代', cost: { food: 800, gold: 200 }, time: 160 });
  assert.deepStrictEqual(T.AGE_DEFS.imperial, { name: '帝王时代', cost: { food: 1000, gold: 800 }, time: 190 });
  assert.strictEqual(T.DEFAULT_TIMELINE.ageMode, 'assume');
  const defaultTechs = new Set(Object.keys(T.DEFAULT_TIMELINE.techs));
  Object.keys(E.TECHS).forEach(id => assert.ok(defaultTechs.has(id), `missing legacy tech ${id}`));
  Object.keys(T.RESEARCH_TECHS).forEach(id => assert.ok(defaultTechs.has(id), `missing research tech ${id}`));
  assert.ok(T.DEFAULT_TIMELINE.builds.length >= 38);
  assert.strictEqual(new Set(T.DEFAULT_TIMELINE.builds.map(b => b.id)).size, T.DEFAULT_TIMELINE.builds.length);
});

test('createTimeline 不修改入参，并清理非法值', () => {
  const input = {
    horizonMinutes: 999,
    startVillagers: -10,
    startFood: -50,
    houseCap: 2,
    efficiency: 99,
    ageMode: 'bogus',
    ages: { feudal: -100, castle: 'x', imperial: '' },
    techs: { dba: true, nope: true },
    manualBirths: [{ time: 10 }, { time: 30, target: 'wood' }],
    moves: [{ t: 99999, from: 'meat', to: 'wood', count: 999 }],
    builds: [
      { id: 'lumber1', enabled: true, count: 99 },
      { id: 'lumber1', enabled: true }
    ]
  };
  const before = JSON.stringify(input);
  const out = T.createTimeline(input);
  assert.strictEqual(JSON.stringify(input), before, 'createTimeline mutated input');
  assert.ok(out.horizonMinutes >= 5 && out.horizonMinutes <= 60);
  assert.ok(out.startVillagers >= 1);
  assert.ok(out.startFood >= 0);
  assert.ok(out.houseCap >= out.startVillagers);
  assert.ok(out.efficiency >= 0.6 && out.efficiency <= 1.1);
  assert.strictEqual(out.ageMode, 'assume');
  assert.strictEqual(out.ages.feudal, 0);
  assert.strictEqual(out.ages.castle, null);
  assert.strictEqual(out.ages.imperial, null);
  const outTechs = new Set(Object.keys(out.techs));
  Object.keys(E.TECHS).forEach(id => assert.ok(outTechs.has(id), `missing legacy tech ${id}`));
  Object.keys(T.RESEARCH_TECHS).forEach(id => assert.ok(outTechs.has(id), `missing research tech ${id}`));
  assert.strictEqual(out.techs.dba, true);
  assert.strictEqual(out.techs.nope, undefined);
  assert.strictEqual(out.builds.filter(b => b.id === 'lumber1').length, 1);
  assert.strictEqual(out.manualBirths[0].time, 30, 'manual birth <25 should be filtered/sorted');
  assert.ok(out.moves[0].t <= out.horizonMinutes * 60);
});

test('ratesFor 对全部池返回有限、非负、非零的速率', () => {
  const input = T.createTimeline({ techs: { dba: true, gm: true, wb: true } });
  const rates = T.ratesFor(input);
  ['meat', 'berries', 'farm', 'wood', 'gold', 'stone', 'idle'].forEach(k => {
    assert.ok(Number.isFinite(rates[k]), `${k} finite`);
    assert.ok(rates[k] >= 0, `${k} non-negative`);
  });
  ['meat', 'berries', 'farm', 'wood', 'gold', 'stone'].forEach(k => assert.ok(rates[k] > 0, `${k} > 0`));
});

console.log('\nEngine randomized invariants');

test('快照引擎 250 组随机状态不产生 NaN/负供需，配平守恒', () => {
  const r = makeRng(0xC0FFEE);
  for (let i = 0; i < 250; i++) {
    const total = randInt(r, 1, 60);
    const age = randInt(r, 1, 4);
    const alloc = {
      food: randInt(r, 0, total),
      wood: randInt(r, 0, total),
      gold: randInt(r, 0, total),
      stone: randInt(r, 0, total),
      other: randInt(r, 0, Math.min(5, total))
    };
    const techs = {};
    Object.keys(E.TECHS).forEach(id => { if (r() < 0.25) techs[id] = true; });
    const production = [];
    const nProd = randInt(r, 0, 2);
    for (let p = 0; p < nProd; p++) {
      const unit = pick(r, E.UNITS);
      if (unit.age > age) continue;
      production.push({ building: unit.building, unit: unit.id, count: randInt(r, 1, 3) });
    }
    const state = E.createState({
      total, age,
      foodSource: pick(r, Object.keys(E.FOOD_SOURCES)),
      efficiency: 0.6 + r() * 0.5,
      farmTech: pick(r, ['none', 'collar', 'plow', 'rotation']),
      techs, alloc,
      trainVillagers: r() < 0.5,
      tcs: randInt(r, 1, 3),
      production,
      includeHousing: r() < 0.5,
      includeFarmReseed: r() < 0.5,
      stock: { food: randInt(r, 0, 1000), wood: randInt(r, 0, 1000), gold: randInt(r, 0, 1000), stone: randInt(r, 0, 1000) }
    });
    const supply = E.getSupply(state);
    const demand = E.getDemand(state);
    const balance = E.getBalance(state);
    allFinite(supply, `supply#${i}`);
    allFinite(demand.demand, `demand#${i}`);
    Object.entries(demand.parts).forEach(([k, v]) => {
      if (typeof v === 'number') finiteNonNegative(v, `demand.parts.${k}#${i}`);
    });
    allFinite(balance.need, `need#${i}`);
    allFinite(balance.net, `net#${i}`);
    allFinite(balance.delta, `delta#${i}`);
    Object.values(supply).forEach(v => finiteNonNegative(v, `supply#${i}`));
    Object.values(demand.demand).forEach(v => finiteNonNegative(v, `demand#${i}`));
    const auto = E.autoAllocate(state);
    const autoSum = auto.food + auto.wood + auto.gold + auto.stone + auto.other;
    assert.strictEqual(autoSum, state.total, `autoAllocate sum #${i}`);
    Object.values(auto).forEach(v => assert.ok(Number.isInteger(v) && v >= 0, `autoAllocate value #${i}`));
    const fit = E.fitAllocation(state);
    const fitSum = fit.food + fit.wood + fit.gold + fit.stone + fit.other;
    assert.ok(fitSum <= state.total, `fitAllocation overflow #${i}`);
    const target = pick(r, E.TARGETS);
    const eta = E.calcEta(state, target.id, { food: 0, wood: 0, gold: 0, stone: 0 });
    assert.ok(eta && (Number.isFinite(eta.eta) || eta.eta === Infinity), `eta#${i} invalid`);
    assert.ok(typeof eta.bottleneck === 'string', `eta bottleneck#${i}`);
    const projection = E.projectStock(state, { minutes: 10, step: 60 });
    ['food', 'wood', 'gold', 'stone'].forEach(k => {
      assert.strictEqual(projection.series[k].points.length, 11, `projection points #${i}`);
      projection.series[k].points.forEach(v => {
        assert.ok(Number.isFinite(v.t) && Number.isFinite(v.value), `projection ${k} #${i}`);
      });
    });
  }
});

console.log('\nTimeline randomized invariants');

test('时间轴 120 组随机输入：资源/人口/TC/事件不变量', () => {
  const r = makeRng(0xBADC0DE);
  const validAges = new Set(['dark', 'feudal', 'castle', 'imperial']);
  for (let i = 0; i < 120; i++) {
    const horizonMinutes = randInt(r, 5, 25);
    const horizon = horizonMinutes * 60;
    const startVillagers = randInt(r, 1, 6);
    const pools = {};
    ['sheep', 'berries', 'deer', 'boar'].forEach(id => {
      pools[id] = { enabled: r() < 0.75, count: randInt(r, 0, 8) };
    });
    if (!['sheep', 'berries', 'deer', 'boar'].some(id => pools[id].enabled)) {
      pools.sheep = { enabled: true, count: 4 };
    }
    const ageTarget = r() < 0.35 ? randInt(r, 120, Math.max(180, horizon - 60)) : null;
    const builds = shuffle(r, T.DEFAULT_BUILDS.filter(b => !b.special && !b.upgrade && !b.water && !b.unsupported))
      .slice(0, randInt(r, 0, 5))
      .map(b => ({
        ...b,
        cost: { ...b.cost },
        enabled: true,
        start: randInt(r, 0, Math.max(0, Math.min(600, horizon - 60))),
        trigger: r() < 0.8 ? 'time' : 'age',
        count: randInt(r, 1, 3),
        qty: randInt(r, 1, 3),
        from: pick(r, ['meat', 'wood', 'gold', 'stone', 'farm']),
        returnTarget: r() < 0.5 ? 'auto' : 'source'
      }));
    const manualBirths = [];
    for (let m = 0; m < randInt(r, 0, 2); m++) {
      manualBirths.push({
        time: randInt(r, 25, horizon),
        target: pick(r, ['meat', 'wood', 'farm', 'gold'])
      });
    }
    const moves = [];
    for (let m = 0; m < randInt(r, 0, 2); m++) {
      const from = pick(r, ['meat', 'wood', 'gold', 'stone', 'farm']);
      let to = pick(r, ['meat', 'wood', 'gold', 'stone', 'farm']);
      if (to === from) to = from === 'wood' ? 'farm' : 'wood';
      moves.push({ t: randInt(r, 0, horizon), from, to, count: randInt(r, 1, 5) });
    }
    const input = {
      horizonMinutes,
      viewMinutes: Math.min(20, horizonMinutes),
      startVillagers,
      startFood: randInt(r, 0, 800),
      startWood: randInt(r, 0, 800),
      startGold: randInt(r, 0, 500),
      startStone: randInt(r, 0, 500),
      houseCap: Math.max(startVillagers + 1, randInt(r, 5, 40)),
      stopAtPop: Math.max(startVillagers, randInt(r, 5, 35)),
      efficiency: 0.6 + r() * 0.5,
      farmTech: pick(r, ['none', 'collar', 'plow', 'rotation']),
      ageMode: r() < 0.5 ? 'actual' : 'assume',
      ages: { feudal: ageTarget, castle: null, imperial: null },
      techs: Object.fromEntries(Object.keys(E.TECHS).filter(() => r() < 0.2).map(id => [id, true])),
      pools,
      autoTrain: r() < 0.6,
      autoHouse: r() < 0.7,
      autoHouseResource: r() < 0.3,
      farmReseed: r() < 0.7,
      startPool: 'meat',
      birthPool: 'meat',
      manualBirths,
      moves,
      builds,
      stopTrainingAt: null
    };
    const result = T.simulateTimeline(input);
    assert.strictEqual(result.horizon, horizon, `horizon #${i}`);
    assert.ok(Array.isArray(result.frames) && result.frames.length >= horizon + 1, `frames #${i}`);
    assert.strictEqual(result.frames[0].t, 0, `frame0 #${i}`);
    for (let t = 0; t < result.frames.length; t++) {
      const f = result.frames[t];
      assert.strictEqual(f.t, t, `frame t #${i}:${t}`);
      ['food', 'wood', 'gold', 'stone'].forEach(k => {
        finiteNonNegative(f.stock[k], `stock.${k} #${i}:${t}`);
      });
      Object.entries(f.pools).forEach(([k, v]) => finiteNonNegative(v, `pools.${k} #${i}:${t}`));
      assert.ok(Number.isFinite(f.pop) && f.pop >= 0, `pop #${i}:${t}`);
      assert.ok(validAges.has(f.age), `age #${i}:${t}`);
      assert.ok(f.tc && typeof f.tc.status === 'string', `tc #${i}:${t}`);
      if (f.ageTask) {
        assert.ok(validAges.has(f.ageTask.age), `ageTask age #${i}:${t}`);
        assert.ok(f.ageTask.start <= t && t < f.ageTask.end, `ageTask window #${i}:${t}`);
        assert.ok(f.ageTask.end <= horizon, `ageTask beyond horizon #${i}:${t}`);
      }
    }
    assert.ok(result.ledger && typeof result.ledger === 'object', `ledger #${i}`);
    Object.entries(result.ledger).forEach(([k, v]) => {
      assert.ok(Number.isFinite(v) && v >= 0, `ledger.${k} #${i}`);
      assert.ok(v <= horizon + 1, `ledger.${k} overflow #${i}`);
    });
    assert.ok(Number.isFinite(result.tcUtilization) && result.tcUtilization >= 0 && result.tcUtilization <= 100, `tcUtilization #${i}`);
    assert.ok(Array.isArray(result.tcBands) && result.tcBands.length > 0, `tcBands #${i}`);
    assert.ok(Array.isArray(result.events), `events #${i}`);
    result.events.forEach((e, idx) => {
      assert.ok(Number.isFinite(e.t), `event t #${i}:${idx}`);
      if (idx > 0) assert.ok(e.t >= result.events[idx - 1].t, `events sorted #${i}:${idx}`);
    });
    assert.ok(Array.isArray(result.segments), `segments #${i}`);
    result.segments.forEach(seg => {
      assert.ok(Number.isFinite(seg.start) && Number.isFinite(seg.end), `segment times #${i}`);
      assert.ok(seg.end >= seg.start, `segment order #${i}`);
    });
    if (input.ageMode === 'assume') {
      assert.strictEqual(result.age, 'dark', `assume age #${i}`);
      assert.strictEqual(result.ledger.age, 0, `assume ledger.age #${i}`);
    }
    const first = T.frameAt(result, -100);
    const last = T.frameAt(result, horizon + 1000);
    assert.strictEqual(first.t, 0, `frameAt clamp low #${i}`);
    assert.strictEqual(last.t, result.frames[result.frames.length - 1].t, `frameAt clamp high #${i}`);
  }
});

test('时间轴结果确定性：同一输入连续跑两次帧数据一致', () => {
  const r = makeRng(0x5EED);
  for (let i = 0; i < 8; i++) {
    const input = {
      horizonMinutes: randInt(r, 5, 12),
      startVillagers: randInt(r, 2, 5),
      startFood: randInt(r, 0, 500),
      startWood: randInt(r, 0, 500),
      houseCap: randInt(r, 5, 20),
      stopAtPop: randInt(r, 5, 20),
      autoTrain: true,
      autoHouse: true,
      farmTech: pick(r, ['none', 'collar']),
      ages: { feudal: r() < 0.5 ? randInt(r, 120, 500) : null },
      ageMode: 'actual',
      techs: { dba: true },
      builds: [],
      moves: []
    };
    const a = T.simulateTimeline(input);
    const b = T.simulateTimeline(input);
    assert.strictEqual(JSON.stringify(a.frames), JSON.stringify(b.frames), `nondeterministic #${i}`);
  }
});

console.log('\nStatic HTML / build tests');

test('index.html 的脚本引用均存在且无重复 id', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const srcs = [...html.matchAll(/<script\s+src="([^"]+)"/g)].map(m => m[1]);
  assert.ok(srcs.length >= 3, 'expected local script tags');
  assert.ok(!srcs.includes('app.js'), 'old snapshot app.js should not be loaded');
  srcs.forEach(src => assert.ok(fs.existsSync(path.join(ROOT, src)), `missing script ${src}`));
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  const dup = ids.filter((id, idx) => ids.indexOf(id) !== idx);
  assert.deepStrictEqual([...new Set(dup)], [], `duplicate ids: ${[...new Set(dup)].join(', ')}`);
});

test('build-single.js 包含三个开发脚本', () => {
  const src = fs.readFileSync(path.join(ROOT, 'build-single.js'), 'utf8');
  ['engine.js', 'timeline-engine.js', 'timeline-plan-ui.js'].forEach(f => {
    assert.ok(src.includes(`'${f}'`), `build-single missing ${f}`);
  });
});

test('单文件存在、已内联引擎，且不引用开发脚本', () => {
  const file = path.join(ROOT, 'AoE2-经济调配计算器.html');
  assert.ok(fs.existsSync(file), 'single file missing');
  const html = fs.readFileSync(file, 'utf8');
  assert.ok(html.length > 300000, 'single file too small');
  assert.ok(html.includes('window.EcoEngine'), 'EcoEngine not inlined');
  assert.ok(html.includes('window.TimelineEngine'), 'TimelineEngine not inlined');
  assert.ok(!/<script\s+src="engine\.js"/.test(html), 'engine.js still external');
  assert.ok(!/<script\s+src="timeline-plan-ui\.js"/.test(html), 'timeline-plan-ui.js still external');
});

console.log(`\nGlobal tests: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  failures.forEach(f => console.log(`  FAIL ${f.name}: ${f.err.message}`));
  process.exit(1);
}
