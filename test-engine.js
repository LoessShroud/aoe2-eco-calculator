'use strict';
const assert = require('assert');
const E = require('./engine.js');

function close(actual, expected, eps = 1e-6, msg = '') {
  assert.ok(Math.abs(actual - expected) < eps, `${msg} expected ${expected}, got ${actual}`);
}

// 1. 基础木材产出
let s = E.createState({
  total: 30, age: 3, foodSource: 'farm', efficiency: 0.9,
  techs: {}, alloc: { food: 0, wood: 30, gold: 0, stone: 0, other: 0 },
  trainVillagers: false, production: [], includeHousing: false, includeFarmReseed: false
});
let sup = E.getSupply(s);
close(sup.wood, 30 * 0.394 * 0.9, 1e-9, 'wood supply');
close(sup.wood * 60, 638.28, 0.02, 'wood per min');

// 2. 1 TC 持续出农的食物需求 & 所需村民
s = E.createState({
  total: 30, age: 3, foodSource: 'farm', efficiency: 1,
  techs: {}, alloc: { food: 10, wood: 20, gold: 0, stone: 0, other: 0 },
  trainVillagers: true, tcs: 1, production: [], includeHousing: false, includeFarmReseed: false
});
let d = E.getDemand(s);
close(d.demand.food, 2, 1e-9, '1 TC food demand');
close(E.getBalance(s).need.food, 2 / (18.5 / 60), 1e-9, 'food villagers needed');

// 3. 单靶场持续出弓兵
s = E.createState({
  total: 30, age: 2, foodSource: 'farm', efficiency: 0.9,
  techs: {}, alloc: { food: 0, wood: 10, gold: 10, stone: 0, other: 0 },
  trainVillagers: false, production: [{ building: 'range', unit: 'archer', count: 1 }],
  includeHousing: false, includeFarmReseed: false
});
d = E.getDemand(s);
close(d.demand.wood, 25 / 35, 1e-9, 'archer wood demand');
close(d.demand.gold, 45 / 35, 1e-9, 'archer gold demand');
let bal = E.getBalance(s);
close(bal.need.wood, (25 / 35) / (0.394 * 0.9), 1e-9, 'archer wood villagers');
close(bal.need.gold, (45 / 35) / (0.382 * 0.9), 1e-9, 'archer gold villagers');

// 4. 自动调配总和守恒
s = E.createState({
  total: 30, age: 2, foodSource: 'farm', efficiency: 0.9,
  techs: {}, alloc: { food: 7, wood: 8, gold: 8, stone: 0, other: 2 },
  trainVillagers: true, tcs: 1,
  production: [{ building: 'range', unit: 'archer', count: 2 }],
  includeHousing: false, includeFarmReseed: true
});
let alloc = E.autoAllocate(s);
assert.strictEqual(alloc.food + alloc.wood + alloc.gold + alloc.stone + alloc.other, 30);
assert.strictEqual(alloc.other, 2);

// 5. ETA 计算
s = E.createState({
  total: 20, age: 2, foodSource: 'farm', efficiency: 1,
  techs: {}, alloc: { food: 10, wood: 0, gold: 10, stone: 0, other: 0 },
  trainVillagers: false, production: [], includeHousing: false, includeFarmReseed: false
});
let eta = E.calcEta(s, 'castle', { food: 0, wood: 0, gold: 0, stone: 0 });
close(eta.eta, 800 / (10 * (18.5 / 60)), 1e-6, 'castle food eta');
assert.strictEqual(eta.bottleneck, 'food');

// 6. 农田补种木材
s = E.createState({
  total: 10, age: 2, foodSource: 'farm', efficiency: 1, farmTech: 'none',
  techs: {}, alloc: { food: 10, wood: 0, gold: 0, stone: 0, other: 0 },
  trainVillagers: false, production: [], includeHousing: false, includeFarmReseed: true
});
d = E.getDemand(s);
close(d.parts.farmReseedWood, 10 * (18.5 / 60) * 60 / 175, 1e-9, 'farm reseed wood');

// 7. 住房木材
s = E.createState({
  total: 10, age: 2, foodSource: 'farm', efficiency: 1,
  techs: {}, alloc: { food: 10, wood: 0, gold: 0, stone: 0, other: 0 },
  trainVillagers: true, tcs: 1, production: [], includeHousing: true, includeFarmReseed: false
});
d = E.getDemand(s);
close(d.parts.housingWood, (1 / 25) * 5, 1e-9, 'housing wood');

// 8. 科技乘算
s = E.createState({
  age: 4, techs: { dba: true, bow: true, tms: true, gm: true, gsm: true, wb: true, hc: true }
});
let m = E.getTechMultipliers(s);
close(m.raw.wood, 1.584, 1e-9, 'wood tech');
close(m.raw.gold, 1.3225, 1e-9, 'gold tech');
close(m.raw.carryOther, 1.10, 1e-9, 'carry other');
close(m.raw.carryFarm, 23.2 / 18.5, 1e-9, 'carry farm');
close(E.FOOD_SOURCES.farm.rate * 60, 18.5, 1e-9, 'farm base per min');
close(E.TECHS.wb.carryFarm * 18.5, 20.6, 1e-9, 'wheelbarrow farm per min');
close(E.TECHS.hc.carryFarm * 18.5, 23.2, 1e-9, 'hand cart farm per min');

// 9. 总人口压缩
s = E.createState({ total: 10, alloc: { food: 20, wood: 20, gold: 10, stone: 0, other: 5 } });
alloc = E.fitAllocation(s);
assert.strictEqual(alloc.food + alloc.wood + alloc.gold + alloc.stone + alloc.other, 10);
assert.deepStrictEqual(alloc, { food: 4, wood: 4, gold: 2, stone: 0, other: 0 });

// 10. 预设合法
Object.entries(E.PRESETS).forEach(([id, p]) => {
  const st = E.createState(p.state);
  const a = st.alloc;
  assert.ok(a.food + a.wood + a.gold + a.stone + a.other <= st.total, `${id} allocation overflow`);
  st.production.forEach(line => {
    const u = E.getUnit(line.unit);
    assert.ok(u, `${id} unit missing`);
    assert.ok(u.age <= st.age, `${id} unit age invalid`);
    assert.strictEqual(E.BUILDINGS[line.building].units.includes(u.id), true, `${id} building mismatch`);
  });
});

// 11. 不可达 ETA
s = E.createState({
  total: 10, age: 2, foodSource: 'farm', efficiency: 1,
  techs: {}, alloc: { food: 10, wood: 0, gold: 0, stone: 0, other: 0 },
  trainVillagers: true, tcs: 1, production: [], includeHousing: false, includeFarmReseed: false
});
eta = E.calcEta(s, 'castle', { food: 0, wood: 0, gold: 0, stone: 0 });
assert.ok(!isFinite(eta.eta), 'eta should be infinity (no gold, negative food)');

// 12. 用游戏内 Mod tooltip 校对的关键单位时间与科技名
assert.strictEqual(E.getUnit('skirm').time, 26, 'skirmisher time');
assert.strictEqual(E.getUnit('eskirm').time, 22, 'elite skirmisher time');
assert.strictEqual(E.getUnit('cavarcher').time, 37, 'cavalry archer time');
assert.strictEqual(E.getUnit('hcavarcher').time, 30, 'heavy cavalry archer time');
assert.ok(E.BUILDINGS.range.units.includes('eskirm'), 'elite skirmisher available');
assert.strictEqual(E.TECHS.wb.name, '独轮手推车', 'wheelbarrow name');
assert.strictEqual(E.TECHS.hc.name, '手推车', 'hand cart name');

// 13. 快照资源曲线：恒定净流量线性外推
s = E.createState({
  total: 10, age: 2, foodSource: 'farm', efficiency: 1,
  techs: {}, alloc: { food: 10, wood: 0, gold: 0, stone: 0, other: 0 },
  trainVillagers: false, tcs: 1, production: [],
  includeHousing: false, includeFarmReseed: false,
  stock: { food: 100, wood: 0, gold: 0, stone: 0 }
});
let proj = E.projectStock(s, { minutes: 10, step: 60 });
close(proj.series.food.start, 100, 1e-9, 'curve start');
close(proj.series.food.rate, 10 * 18.5 / 60, 1e-9, 'curve rate');
close(proj.series.food.end, 100 + 10 * 18.5 / 60 * 600, 1e-6, 'curve end');
assert.ok(!isFinite(proj.series.food.zeroAt), 'positive curve has no zero crossing');
assert.strictEqual(proj.series.food.points.length, 11);

s = E.createState({
  total: 0, age: 2, alloc: { food: 0, wood: 0, gold: 0, stone: 0, other: 0 },
  trainVillagers: false, production: [{ building: 'range', unit: 'archer', count: 1 }],
  includeHousing: false, includeFarmReseed: false, techs: {},
  stock: { food: 0, wood: 10, gold: 0, stone: 0 }
});
proj = E.projectStock(s, { minutes: 10, step: 60 });
assert.ok(proj.series.wood.rate < 0, 'wood curve should be negative');
close(proj.series.wood.zeroAt, 10 / (25 / 35), 1e-9, 'wood zero crossing');
assert.ok(proj.series.wood.end < 0, 'wood curve should end negative');

console.log('All engine tests passed.');
console.log('archer preset:', E.getBalance(E.createState(E.PRESETS.archer.state)));
