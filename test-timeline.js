'use strict';

const assert = require('assert');
const T = require('./timeline-engine.js');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}
function close(a, b, eps = 1e-6, msg = '') {
  assert.ok(Math.abs(a - b) <= eps, `${msg} expected ${b}, got ${a}`);
}

// 升时代前置测试夹具：0 秒完成、0 成本，避免把资源/时间变量混进断言。
function prereqBuild(id, name, age) {
  return {
    id, name, cost: {}, time: 1, age, trigger: 'age', triggerAge: age,
    enabled: true, start: 0,
    from: 'meat', count: 1, returnTarget: 'source', kind: 'economic'
  };
}
function darkBuilds() {
  return [prereqBuild('lumber1', '伐木场', 'dark'), prereqBuild('mill1', '磨坊', 'dark')];
}
function feudalBuilds() {
  return [prereqBuild('market1', '市场', 'feudal'), prereqBuild('blacksmith1', '铁匠铺', 'feudal')];
}

console.log('Timeline engine tests');

test('默认 20 分钟：帧完整、资源非负、人口不超目标', () => {
  const r = T.simulateTimeline({});
  assert.strictEqual(r.horizon, 1200);
  assert.strictEqual(r.frames.length, 1201);
  assert.strictEqual(r.samples[0].t, 0);
  assert.strictEqual(r.samples[r.samples.length - 1].t, 1200);
  assert.ok(r.end.pop <= r.input.stopAtPop);
  assert.ok(r.maxPop >= 20);
  r.frames.forEach(f => {
    ['food', 'wood', 'gold', 'stone'].forEach(k => {
      assert.ok(Number.isFinite(f.stock[k]) && f.stock[k] >= -1e-9, `${k} negative at ${f.t}`);
    });
  });
  const total = Object.values(r.ledger).reduce((a, b) => a + b, 0);
  assert.strictEqual(total, 1200);
});

test('3 村采肉 60 秒，无训练时按加权肉率增加食物', () => {
  const r = T.simulateTimeline({
    startFood: 200,
    autoTrain: false,
    autoHouse: false,
    horizonMinutes: 5,
    viewMinutes: 5
  });
  const f = T.frameAt(r, 60);
  close(f.stock.food, 200 + 3 * r.rates.meat * 60, 0.01);
  assert.strictEqual(f.pop, 3);
});

test('首个村民在 25 秒出生，初始 3 村变 4 村', () => {
  const r = T.simulateTimeline({});
  assert.strictEqual(r.births[0].t, 25);
  assert.strictEqual(r.births[0].n, 4);
  assert.strictEqual(T.frameAt(r, 24).pop, 3);
  assert.strictEqual(T.frameAt(r, 25).pop, 4);
});

test('抽调守恒：肉 → 木材 2 人，总数不变', () => {
  const r = T.simulateTimeline({
    autoTrain: false,
    autoHouse: false,
    horizonMinutes: 5,
    viewMinutes: 5,
    moves: [{ id: 'm1', t: 10, from: 'meat', to: 'wood', count: 2 }]
  });
  const before = T.frameAt(r, 9);
  const after = T.frameAt(r, 10);
  assert.strictEqual(before.pools.meat, 3);
  assert.strictEqual(after.pools.meat, 1);
  assert.strictEqual(after.pools.wood, 2);
  const sum = p => Object.values(p).reduce((a, b) => a + b, 0);
  assert.strictEqual(sum(before.pools), sum(after.pools));
});

test('肉耗尽后 15 人留在肉池闲置，不自动转农田', () => {
  const r = T.simulateTimeline({
    startVillagers: 15,
    houseCap: 20,
    autoTrain: false,
    autoHouse: false,
    startPool: 'meat',
    birthPool: 'meat',
    horizonMinutes: 10,
    viewMinutes: 5,
    pools: {
      sheep: { enabled: true, count: 1 },
      berries: { enabled: false, count: 0 },
      deer: { enabled: false, count: 0 },
      boar: { enabled: false, count: 0 }
    }
  });
  assert.ok(r.depletions.some(d => d.pool === 'meat'));
  const f = T.frameAt(r, 500);
  assert.strictEqual(f.pools.meat, 15);
  assert.strictEqual(f.idle, 15);
  assert.strictEqual(f.idlePools.meat, 15);
  assert.strictEqual(f.pools.farm, 0);
  assert.ok(r.events.some(e => e.kind === 'idle'));
});

test('房屋 25 秒完成，人口上限 +5', () => {
  const r = T.simulateTimeline({});
  const f = T.frameAt(r, 50);
  assert.strictEqual(f.houseCap, 10);
  assert.ok(r.events.some(e => e.kind === 'house_done' && e.t === 50));
});

test('默认农田补种不使木材为负', () => {
  const r = T.simulateTimeline({});
  assert.ok(r.frames.every(f => f.stock.wood >= -1e-9));
});

test('目标人口 10：不会超过目标，且出现 planned 空闲', () => {
  const r = T.simulateTimeline({ stopAtPop: 10 });
  assert.strictEqual(r.maxPop, 10);
  assert.ok(r.ledger.planned > 0);
  assert.ok(r.frames.every(f => f.pop <= 10));
});

test('浆果耗尽后 3 人留在浆果池闲置', () => {
  const r = T.simulateTimeline({
    startVillagers: 3,
    startFood: 0,
    autoTrain: false,
    autoHouse: false,
    horizonMinutes: 5,
    viewMinutes: 5,
    startPool: 'berries',
    birthPool: 'berries',
    pools: {
      sheep: { enabled: true, count: 1 },
      berries: { enabled: true, count: 1 },
      deer: { enabled: false, count: 0 },
      boar: { enabled: false, count: 0 }
    }
  });
  assert.ok(r.depletions.some(d => d.pool === 'berries'));
  const f = T.frameAt(r, 200);
  assert.strictEqual(f.pools.berries, 3);
  assert.strictEqual(f.idlePools.berries, 3);
  assert.strictEqual(f.pools.farm, 0);
  assert.strictEqual(f.idle, 3);
});

test('肉池上限 = 羊 + 鹿 + 猪总肉量，采集率为加权平均', () => {
  const r = T.simulateTimeline({ horizonMinutes: 5, viewMinutes: 5 });
  assert.strictEqual(r.input.pools.deer.enabled, true);
  assert.strictEqual(r.input.pools.boar.enabled, true);
  assert.strictEqual(r.input.pools.meat.count, 8 * 100 + 3 * 100 + 2 * 340);
  const meatWeight = r.input.pools.meat.count;
  const sheepWeight = 8 * 100;
  const huntWeight = 3 * 100 + 2 * 340;
  const carry = r.rates.meat / ((sheepWeight / meatWeight) * 0.2997 + (huntWeight / meatWeight) * 0.369);
  // 加权平均的基础率应位于羊与猎之间；carry 为统一的科技/效率乘数。
  assert.ok(carry > 0.8 && carry < 1.05);
  assert.ok(r.rates.meat > r.rates.berries * 0.9);
});

test('frameAt 对时间和边界做 clamp', () => {
  const r = T.simulateTimeline({ horizonMinutes: 5, viewMinutes: 5 });
  assert.strictEqual(T.frameAt(r, -10).t, 0);
  assert.strictEqual(T.frameAt(r, 99999).t, 300);
});

test('科技乘算进入 ratesFor', () => {
  const base = T.simulateTimeline({}).rates;
  const teched = T.simulateTimeline({
    techs: { dba: true, wa: true, wb: true, hc: true }
  }).rates;
  assert.ok(teched.farm > base.farm);
  assert.ok(teched.wood > base.wood);
});

test('出生目标池：显式指定后，后续村民默认继承去向', () => {
  const r = T.simulateTimeline({
    startVillagers: 1,
    startFood: 1000,
    horizonMinutes: 5,
    viewMinutes: 5,
    birthTargets: { 1: 'wood' }
  });
  assert.ok(r.births.length >= 2);
  assert.strictEqual(r.births[0].targetPool, 'wood');
  assert.strictEqual(r.births[0].pool, 'wood');
  assert.strictEqual(r.births[0].explicit, true);
  assert.strictEqual(r.births[1].targetPool, 'wood');
  assert.strictEqual(r.births[1].explicit, false);
});

test('手动训练位：不打断自动出农，在指定 25 秒槽出生', () => {
  const r = T.simulateTimeline({
    startFood: 1000,
    stopAtPop: 9,
    manualBirths: [{ time: 175, target: 'wood' }],
    horizonMinutes: 5,
    viewMinutes: 5
  });
  assert.strictEqual(r.births.length, 7);
  assert.strictEqual(r.births[6].t, 175);
  assert.strictEqual(r.births[6].targetPool, 'wood');
  assert.strictEqual(r.births[6].pool, 'wood');
  assert.strictEqual(r.end.pop, 10);
});

test('停农：在训练完成前取消并退还 50 食物', () => {
  const r = T.simulateTimeline({
    startFood: 200,
    startVillagers: 3,
    stopTrainingAt: 10,
    horizonMinutes: 5,
    viewMinutes: 5,
    autoHouse: false
  });
  assert.strictEqual(r.births.length, 0);
  assert.strictEqual(r.end.pop, 3);
  assert.ok(r.events.some(e => e.kind === 'stop_train'));
  assert.ok(r.end.stock.food > 150);
});

test('TC 分段覆盖全程，利用率按训练秒数计算，缺食物时标 forced', () => {
  const r = T.simulateTimeline({});
  const total = r.tcBands.reduce((sum, band) => sum + band.duration, 0);
  assert.ok(Math.abs(total - r.horizon) < 1e-9);
  close(r.tcUtilization, (r.ledger.train / r.horizon) * 100, 1e-9);
  const poor = T.simulateTimeline({ startFood: 0, horizonMinutes: 5, viewMinutes: 5 });
  assert.ok(poor.tcBands.some(band => band.kind === 'forced'));
});

test('建造：定时开工扣费、进度完成并把村民送回来源池', () => {
  const r = T.simulateTimeline({
    startVillagers: 3,
    startPool: 'wood',
    birthPool: 'wood',
    startWood: 200,
    stopAtPop: 3,
    autoTrain: false,
    autoHouse: false,
    horizonMinutes: 2,
    viewMinutes: 2,
    builds: [{
      id: 'lumber1', name: '伐木场', cost: { wood: 100 }, time: 20,
      enabled: true, start: 0, from: 'wood', count: 1, returnPool: 'wood'
    }]
  });
  assert.ok(r.builds.lumber1, 'build state');
  assert.strictEqual(r.builds.lumber1.doneAt, 20);
  assert.strictEqual(T.frameAt(r, 20).builds.lumber1.builders, 0);
  const mid = T.frameAt(r, 10);
  assert.strictEqual(mid.builds.lumber1.status, 'building');
  close(mid.builds.lumber1.progress, 0.5, 0.02);
  assert.ok(r.events.some(e => e.kind === 'build_start'));
  assert.ok(r.events.some(e => e.kind === 'build_done'));
});

test('建造：调配进入临时建造池也能扣费开工并完成', () => {
  const r = T.simulateTimeline({
    startVillagers: 3,
    startPool: 'wood',
    birthPool: 'wood',
    startWood: 110,
    stopAtPop: 3,
    autoTrain: false,
    autoHouse: false,
    horizonMinutes: 2,
    viewMinutes: 2,
    moves: [{ t: 10, from: 'wood', to: 'build:lumber1', count: 2 }],
    builds: [{
      id: 'lumber1', name: '伐木场', cost: { wood: 100 }, time: 20,
      enabled: true, start: 0, from: 'wood', count: 0, returnPool: 'wood'
    }]
  });
  assert.ok(r.builds.lumber1.doneAt >= 20 && r.builds.lumber1.doneAt <= 30);
  assert.strictEqual(T.frameAt(r, r.builds.lumber1.doneAt).builds.lumber1.builders, 0);
  assert.ok(r.builds.lumber1.progress >= 1);
  assert.ok(r.events.some(e => e.kind === 'build_start'));
});

test('建造：指定时刻资源不足时拒绝计划', () => {
  const r = T.simulateTimeline({
    startVillagers: 3,
    startPool: 'wood',
    birthPool: 'wood',
    startWood: 0,
    stopAtPop: 3,
    autoTrain: false,
    autoHouse: false,
    horizonMinutes: 1,
    viewMinutes: 1,
    builds: [{
      id: 'lumber1', name: '伐木场', cost: { wood: 100 }, time: 20,
      enabled: true, start: 0, from: 'wood', count: 1, returnPool: 'wood'
    }]
  });
  assert.strictEqual(T.frameAt(r, 1).builds.lumber1.status, 'rejected');
  assert.ok(r.events.some(e => e.kind === 'warning' && e.warningKind === 'plan_rejected'));
});

test('建造：全建筑库数据与解锁字段', () => {
  assert.strictEqual(T.DEFAULT_BUILDS.length, 38);
  const byId = id => T.DEFAULT_BUILDS.find(b => b.id === id);
  const lumber = byId('lumber1');
  const castle = byId('castle1');
  const market = byId('market1');
  assert.strictEqual(lumber.cost.wood, 100);
  assert.strictEqual(lumber.time, 35);
  assert.strictEqual(castle.cost.stone, 650);
  assert.strictEqual(castle.time, 200);
  assert.strictEqual(castle.age, 'castle');
  assert.deepStrictEqual(market.requires, ['mill1']);
  assert.strictEqual(byId('barracks').cost.wood, 175);
  assert.strictEqual(byId('barracks').time, 50);
  assert.strictEqual(byId('bombard').age, 'imperial');
  assert.strictEqual(byId('wonder').time, 3500);
  assert.strictEqual(byId('towncenter').special, true);
  assert.strictEqual(byId('guardTower').upgrade, true);
  assert.strictEqual(byId('dock').water, true);
  assert.strictEqual(byId('donjon').unique, true);
  assert.strictEqual(T.buildSpeed(1), 1);
  close(T.buildSpeed(2), 4 / 3, 1e-9);
  close(T.buildSpeed(4), 2, 1e-9);
});

test('建造：帝国时代解锁与 blocked 原因', () => {
  const base = {
    startVillagers: 3, startPool: 'meat', birthPool: 'meat',
    startGold: 200, startStone: 200, autoTrain: false, autoHouse: false,
    stopAtPop: 3, horizonMinutes: 3, viewMinutes: 3,
    ages: { imperial: 60 },
    builds: [{
      id: 'bombard', name: '炮塔', cost: { gold: 100, stone: 125 }, time: 5,
      age: 'imperial', trigger: 'age', triggerAge: 'imperial',
      enabled: true, start: 0, from: 'meat', count: 1,
      returnTarget: 'source', kind: 'military'
    }]
  };
  const blocked = T.simulateTimeline(base);
  assert.strictEqual(T.frameAt(blocked, 59).builds.bombard.status, 'blocked');
  assert.strictEqual(T.frameAt(blocked, 59).builds.bombard.blockedReason, '未到帝王时代');
  const r = T.simulateTimeline(base);
  assert.strictEqual(T.frameAt(r, 61).builds.bombard.status, 'building');
  assert.strictEqual(T.DEFAULT_TIMELINE.ages.imperial, null);
});

test('建造：经济建筑 auto 完成后返回相关资源池', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startPool: 'meat', birthPool: 'meat',
    startWood: 300, autoTrain: false, autoHouse: false, stopAtPop: 3,
    horizonMinutes: 1, viewMinutes: 1,
    builds: [{
      id: 'lumber1', name: '伐木场', cost: { wood: 100 }, time: 5,
      enabled: true, start: 0, from: 'meat', count: 1,
      returnTarget: 'auto', kind: 'economic', relatedPool: 'wood'
    }]
  });
  assert.strictEqual(r.builds.lumber1.doneAt, 5);
  assert.strictEqual(T.frameAt(r, 6).pools.wood, 1);
  assert.strictEqual(T.frameAt(r, 6).pools['build:lumber1'], 0);
  assert.strictEqual(r.completedBuilds ? r.completedBuilds.lumber1 : 5, 5);
});

test('建造：军事建筑 source 完成后回原池，并按时代解锁', () => {
  const base = {
    startVillagers: 3, startPool: 'meat', birthPool: 'meat',
    startStone: 700, autoTrain: false, autoHouse: false, stopAtPop: 3,
    horizonMinutes: 3, viewMinutes: 3,
    ages: { castle: 60 },
    builds: [{
      id: 'castle1', name: '城堡', cost: { stone: 650 }, time: 5,
      age: 'castle', trigger: 'age', triggerAge: 'castle',
      enabled: true, start: 0, from: 'meat', count: 1,
      returnTarget: 'source', kind: 'military'
    }]
  };
  const blocked = T.simulateTimeline(base);
  assert.strictEqual(T.frameAt(blocked, 59).builds.castle1.status, 'blocked');
  assert.strictEqual(T.frameAt(blocked, 59).builds.castle1.blockedReason, '未到城堡时代');
  const r = T.simulateTimeline({ ...base, startStone: 700, horizonMinutes: 3 });
  const started = T.frameAt(r, 61);
  assert.strictEqual(started.builds.castle1.status, 'building');
  assert.strictEqual(T.frameAt(r, 66).pools.meat, 3);
});

test('建造：市场需要磨坊前置，时代未到时不启动', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startPool: 'wood', birthPool: 'wood',
    startWood: 500, autoTrain: false, autoHouse: false, stopAtPop: 3,
    horizonMinutes: 2, viewMinutes: 2,
    ages: { feudal: 20 },
    builds: [{
      id: 'market1', name: '市场', cost: { wood: 175 }, time: 20,
      age: 'feudal', trigger: 'age', triggerAge: 'feudal',
      enabled: true, start: 0, from: 'wood', count: 1,
      returnTarget: 'auto', kind: 'economic', relatedPool: 'gold', requires: ['mill1']
    }]
  });
  const f = T.frameAt(r, 60);
  assert.strictEqual(f.builds.market1.status, 'blocked');
  assert.ok(/缺少前置/.test(f.builds.market1.blockedReason));
});

test('建造：单计划多数量按人数轮转分配并逐座完成', () => {
  const r = T.simulateTimeline({
    startVillagers: 4, startPool: 'wood', birthPool: 'wood',
    startWood: 500, autoTrain: false, autoHouse: false, stopAtPop: 4,
    horizonMinutes: 2, viewMinutes: 2,
    builds: [{
      id: 'market1', name: '市场', cost: { wood: 100 }, time: 10,
      enabled: true, start: 0, from: 'wood', count: 4, qty: 3,
      returnTarget: 'source', kind: 'economic', relatedPool: 'gold'
    }]
  });
  const f1 = T.frameAt(r, 1);
  assert.strictEqual(f1.builds.market1.qty, 3);
  assert.strictEqual(f1.builds.market1.sitesStarted, 3);
  assert.strictEqual(f1.builds.market1.builders, 4);
  assert.strictEqual(T.frameAt(r, 8).builds.market1.sitesDone, 1);
  const end = T.frameAt(r, 11);
  assert.strictEqual(end.builds.market1.status, 'done');
  assert.strictEqual(end.builds.market1.sitesDone, 3);
  assert.strictEqual(end.pools['build:market1'], 0);
  assert.ok(end.stock.wood > 199);
});

test('房屋：资源自动补房不占用建造时间', () => {
  const r = T.simulateTimeline({
    startVillagers: 5, houseCap: 5, startWood: 200,
    autoTrain: false, autoHouse: false, autoHouseResource: true,
    horizonMinutes: 1, viewMinutes: 1
  });
  const f = T.frameAt(r, 0);
  assert.strictEqual(f.houseCap, 10);
  assert.strictEqual(f.stock.wood, 175);
  assert.ok(r.events.some(e => e.kind === 'house_resource'));
});

test('农田：3 村自动开 3 块田，8 秒后开始产粮', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 0, startWood: 500, startPool: 'farm',
    birthPool: 'farm', autoTrain: false, autoHouse: false, farmReseed: true,
    horizonMinutes: 1, stopAtPop: 3,
    pools: {
      sheep: { enabled: false, count: 0 }, berries: { enabled: false, count: 0 },
      deer: { enabled: false, count: 0 }, boar: { enabled: false, count: 0 }
    }
  });
  const f0 = T.frameAt(r, 0);
  assert.strictEqual(f0.farmCount, 3);
  assert.strictEqual(f0.farmFood, 525);
  assert.strictEqual(f0.stock.wood, 320);
  assert.strictEqual(T.frameAt(r, 8).stock.food, 0);
  assert.ok(T.frameAt(r, 9).stock.food > 0);
});

test('农田：木材不足时不强开田并报警', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 0, startWood: 0, startPool: 'farm',
    birthPool: 'farm', autoTrain: false, autoHouse: false, farmReseed: true,
    horizonMinutes: 1, stopAtPop: 3,
    pools: {
      sheep: { enabled: false, count: 0 }, berries: { enabled: false, count: 0 },
      deer: { enabled: false, count: 0 }, boar: { enabled: false, count: 0 }
    }
  });
  const f = T.frameAt(r, 0);
  assert.strictEqual(f.farmCount, 0);
  assert.strictEqual(f.pools.farm, 0);
  assert.strictEqual(f.pools.build, 3);
  assert.ok(r.warnings.some(w => w.kind === 'farm_wood_short'));
});

test('农田：木材不足时直接调入农田的村民转入建筑池', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 0, startWood: 0, startPool: 'meat',
    birthPool: 'meat', autoTrain: false, autoHouse: false, farmReseed: true,
    horizonMinutes: 1, stopAtPop: 3,
    moves: [{ t: 0, from: 'meat', to: 'farm', count: 2 }],
    pools: {
      sheep: { enabled: false, count: 0 }, berries: { enabled: false, count: 0 },
      deer: { enabled: false, count: 0 }, boar: { enabled: false, count: 0 }
    }
  });
  const f = T.frameAt(r, 0);
  assert.strictEqual(f.farmCount, 0);
  assert.strictEqual(f.pools.meat, 1);
  assert.strictEqual(f.pools.build, 2);
  assert.ok(r.warnings.some(w => w.kind === 'farm_wood_short'));
});

test('农田：关闭自动复耕后耗尽进建筑池', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 0, startWood: 500, startPool: 'farm',
    birthPool: 'farm', autoTrain: false, autoHouse: false, farmReseed: false,
    horizonMinutes: 15, stopAtPop: 3,
    pools: {
      sheep: { enabled: false, count: 0 }, berries: { enabled: false, count: 0 },
      deer: { enabled: false, count: 0 }, boar: { enabled: false, count: 0 }
    }
  });
  const f = T.frameAt(r, 700);
  assert.strictEqual(f.farmCount, 0);
  assert.strictEqual(f.pools.farm, 0);
  assert.strictEqual(f.pools.build, 3);
});

test('升时代：actual 模式扣 500 食物并占用 TC 130 秒', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startWood: 200, startGold: 100, startStone: 200,
    startPool: 'meat', birthPool: 'meat', autoTrain: false, autoHouse: false,
    horizonMinutes: 5, ages: { feudal: 136 }, ageMode: 'actual',
    builds: darkBuilds()
  });
  assert.strictEqual(r.age, 'feudal');
  assert.strictEqual(r.ledger.age, 130);
  assert.ok(Math.abs(r.tcAgeUtilization - (130 / r.horizon) * 100) < 1e-9);
  const f6 = T.frameAt(r, 6);
  assert.strictEqual(f6.ageTask.age, 'feudal');
  assert.strictEqual(f6.ageTask.cost.food, 500);
  assert.strictEqual(T.frameAt(r, 135).age, 'dark');
  assert.strictEqual(T.frameAt(r, 136).age, 'feudal');
  assert.ok(r.events.some(e => e.kind === 'age_complete' && e.t === 136));
});

test('升时代：缺 2 个黑暗建筑时不升，并给出前置提示', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, autoTrain: false, autoHouse: false,
    horizonMinutes: 5, ages: { feudal: 130 }, ageMode: 'actual'
  });
  assert.strictEqual(r.age, 'dark');
  assert.strictEqual(r.ledger.age, 0);
  const f = T.frameAt(r, 130);
  assert.strictEqual(f.agePrereqMet, false);
  assert.strictEqual(f.agePrereq.count, 0);
  assert.ok(r.events.some(e => e.kind === 'warning' && e.warningKind === 'age_prereq'));
});

test('升封建：自动伐木场 + 自动磨坊也计入 2 个黑暗建筑', () => {
  const auto = (id, name) => ({
    id, name, cost: {}, time: 1, age: 'dark', trigger: 'time',
    enabled: true, visible: false, auto: true, start: 0,
    from: 'meat', count: 1, returnTarget: 'source', kind: 'economic'
  });
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, autoTrain: false, autoHouse: false,
    horizonMinutes: 5, ages: { feudal: 130 }, ageMode: 'actual',
    builds: [auto('lumberAuto', '自动伐木场'), auto('millAuto', '自动磨坊')]
  });
  const f = T.frameAt(r, 10);
  assert.strictEqual(f.agePrereq.count, 2);
  assert.strictEqual(f.agePrereqMet, true);
  assert.ok(r.events.some(e => e.kind === 'age_start' && e.age === 'feudal'));
});

test('升封建：自动金矿场 + 自动石矿场也计入 2 个黑暗建筑', () => {
  const auto = (id, name) => ({
    id, name, cost: {}, time: 1, age: 'dark', trigger: 'time',
    enabled: true, visible: false, auto: true, start: 0,
    from: 'meat', count: 1, returnTarget: 'source', kind: 'economic'
  });
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, autoTrain: false, autoHouse: false,
    horizonMinutes: 5, ages: { feudal: 130 }, ageMode: 'actual',
    builds: [auto('goldMineAuto', '自动金矿场'), auto('stoneMineAuto', '自动石矿场')]
  });
  const f = T.frameAt(r, 10);
  assert.strictEqual(f.agePrereq.count, 2);
  assert.strictEqual(f.agePrereqMet, true);
  assert.ok(r.events.some(e => e.kind === 'age_start' && e.age === 'feudal'));
});

test('升城堡：需要 2 个封建建筑', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 2000, startWood: 500, startGold: 500, startStone: 500,
    startPool: 'meat', birthPool: 'meat', autoTrain: false, autoHouse: false,
    horizonMinutes: 10, ages: { feudal: 0, castle: 200 }, ageMode: 'actual',
    builds: [...darkBuilds(), ...feudalBuilds()]
  });
  assert.strictEqual(r.age, 'castle');
  assert.ok(r.events.some(e => e.kind === 'age_start' && e.age === 'feudal'));
  const castleStart = r.events.find(e => e.kind === 'age_start' && e.age === 'castle');
  assert.ok(castleStart && castleStart.t >= 135 && castleStart.t <= 145);
  assert.ok(r.events.some(e => e.kind === 'age_complete' && e.age === 'castle'));
});

test('升帝王：1 城堡或 2 城堡时代建筑后升级', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 5000, startWood: 2000, startGold: 2000, startStone: 500,
    startPool: 'meat', birthPool: 'meat', autoTrain: false, autoHouse: false,
    horizonMinutes: 10, ages: { feudal: 0, castle: 0, imperial: 0 }, ageMode: 'actual',
    builds: [
      ...darkBuilds(), ...feudalBuilds(),
      prereqBuild('university', '大学', 'castle'),
      prereqBuild('siege', '攻城武器厂', 'castle')
    ]
  });
  assert.strictEqual(r.age, 'imperial');
  const starts = r.events.filter(e => e.kind === 'age_start').map(e => e.age);
  assert.ok(starts.includes('feudal') && starts.includes('castle') && starts.includes('imperial'));
  assert.ok(r.events.some(e => e.kind === 'age_complete' && e.age === 'imperial'));
  assert.strictEqual(r.tcAgeUtilization, (r.ledger.age / r.horizon) * 100);
});

test('升时代：assume 模式不扣资源、不占 TC', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, autoTrain: false, autoHouse: false,
    horizonMinutes: 5, ages: { feudal: 130 }, ageMode: 'assume'
  });
  assert.strictEqual(r.age, 'dark');
  assert.strictEqual(r.ledger.age, 0);
  assert.strictEqual(r.tcAgeUtilization, 0);
  assert.ok(!r.events.some(e => e.kind === 'age_start'));
  assert.ok(T.frameAt(r, 130).stock.food >= 1000);
});

test('升时代：升级期间不出农，目标前 25 秒自动出农让位', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startWood: 200, startGold: 100, startStone: 200,
    startPool: 'meat', birthPool: 'meat', autoTrain: true, autoHouse: false,
    houseCap: 20, stopAtPop: 10, horizonMinutes: 8,
    ages: { feudal: 200 }, ageMode: 'actual', builds: darkBuilds()
  });
  assert.strictEqual(T.frameAt(r, 45).tc.status, 'train');
  assert.strictEqual(T.frameAt(r, 70).tc.status, 'age');
  assert.strictEqual(r.ledger.age, 130);
  assert.ok(r.births.every(b => b.t < 70 || b.t >= 200));
  assert.ok(r.events.some(e => e.kind === 'age_start' && e.t === 70));
});

test('升时代：默认 ageMode 为 assume，显式 actual 保留', () => {
  assert.strictEqual(T.createTimeline({}).ageMode, 'assume');
  assert.strictEqual(T.createTimeline({ ageMode: 'actual' }).ageMode, 'actual');
});

test('科技：双刃斧到封建后研究，木材 ×1.2', () => {
  const base = {
    startVillagers: 3, startFood: 1000, startWood: 1000,
    autoTrain: false, autoHouse: false, horizonMinutes: 2,
    ages: { feudal: 0 }, ageMode: 'assume', techPlan: ['dba'],
    builds: [prereqBuild('lumber1', '伐木场', 'dark')]
  };
  const r = T.simulateTimeline(base);
  const start = r.events.find(e => e.kind === 'tech_start' && e.tech === 'dba');
  const end = r.events.find(e => e.kind === 'tech_complete' && e.tech === 'dba');
  assert.ok(start && start.t === 5, '伐木场 5 秒完成后开始研究');
  assert.ok(end && end.t === 30, '25 秒后完成');
  assert.strictEqual(end.siteKey, 'lumber1#0');
  assert.strictEqual(start.siteKey, 'lumber1#0');
  assert.strictEqual(start.buildingId, 'lumber1');
  assert.strictEqual(start.buildingName, '伐木场');
  assert.strictEqual(r.techs.dba, true);
  assert.strictEqual(T.frameAt(r, 5).techStates.dba.status, 'researching');
  assert.strictEqual(T.frameAt(r, 30).techStates.dba.status, 'done');
  const noTech = T.simulateTimeline({ ...base, techPlan: [] });
  close(r.rates.wood, noTech.rates.wood * 1.2, 1e-9);
});

test('科技：缺少对应建筑时等待，不扣资源', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startWood: 1000,
    autoTrain: false, autoHouse: false, horizonMinutes: 2,
    ages: { feudal: 0 }, ageMode: 'assume', techPlan: ['dba']
  });
  assert.strictEqual(r.events.some(e => e.kind === 'tech_start'), false);
  assert.strictEqual(r.techs.dba, false);
  assert.strictEqual(T.frameAt(r, 0).techStates.dba.status, 'building');
  assert.strictEqual(T.frameAt(r, 0).stock.food, 1000);
});

test('科技：单采矿场金/石串行', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startWood: 1000,
    autoTrain: false, autoHouse: false, horizonMinutes: 3,
    ages: { feudal: 0 }, ageMode: 'assume', techPlan: ['gm', 'sm'],
    builds: [prereqBuild('goldMineAuto', '金矿场', 'dark')]
  });
  const starts = r.events.filter(e => e.kind === 'tech_start').map(e => [e.tech, e.t]);
  assert.deepStrictEqual(starts, [['gm', 5], ['sm', 35]]);
  assert.strictEqual(r.techs.gm, true);
  assert.strictEqual(r.techs.sm, true);
});

test('科技：两座采矿场金/石并行', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startWood: 1000,
    autoTrain: false, autoHouse: false, horizonMinutes: 3,
    ages: { feudal: 0 }, ageMode: 'assume', techPlan: ['gm', 'sm'],
    builds: [
      prereqBuild('goldMineAuto', '金矿场', 'dark'),
      prereqBuild('stoneMineAuto', '石矿场', 'dark')
    ]
  });
  const starts = r.events.filter(e => e.kind === 'tech_start').map(e => [e.tech, e.t]);
  assert.deepStrictEqual(starts, [['gm', 5], ['sm', 5]]);
  assert.ok(r.techTasks.length === 0);
});

test('科技：马轭提高新农田容量，未到封建不研究', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startWood: 1000,
    autoTrain: false, autoHouse: false, horizonMinutes: 2,
    ages: { feudal: 0 }, ageMode: 'assume', techPlan: ['collar'],
    builds: [prereqBuild('mill1', '磨坊', 'dark')]
  });
  assert.strictEqual(r.techs.collar, true);
  assert.strictEqual(r.farmTech, 'collar');
  const blocked = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startWood: 1000,
    autoTrain: false, autoHouse: false, horizonMinutes: 2,
    ages: {}, ageMode: 'assume', techPlan: ['collar'],
    builds: [prereqBuild('mill1', '磨坊', 'dark')]
  });
  assert.strictEqual(blocked.events.some(e => e.kind === 'tech_start'), false);
  assert.strictEqual(T.frameAt(blocked, 0).techStates.collar.status, 'age');
});

test('TC 科技：织布机占用 TC 25 秒', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startWood: 1000,
    autoTrain: false, autoHouse: false, horizonMinutes: 2,
    tcTechPlan: [{ id: 'loom', at: 5 }]
  });
  const start = r.events.find(e => e.kind === 'tc_tech_start' && e.tech === 'loom');
  const end = r.events.find(e => e.kind === 'tc_tech_complete' && e.tech === 'loom');
  assert.ok(start && start.t === 5, '织布机在计划时刻开始');
  assert.ok(end && end.t === 30, '25 秒后完成');
  assert.strictEqual(r.tcTechs.loom, true);
  assert.strictEqual(r.ledger.tcTech, 25);
  assert.strictEqual(r.tcTechResearchSeconds, 25);
  assert.strictEqual(T.frameAt(r, 5).tc.status, 'tcTech');
  assert.strictEqual(T.frameAt(r, 30).tcTechStates.loom.status, 'done');
});

test('TC 科技：独轮手推车→手推车串行，效果接入科技倍率', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startWood: 1000,
    autoTrain: false, autoHouse: false, horizonMinutes: 3,
    ages: { feudal: 0, castle: 0 }, ageMode: 'assume',
    tcTechPlan: [{ id: 'wheelbarrow', at: 5 }, { id: 'handCart', at: 90 }]
  });
  const starts = r.events.filter(e => e.kind === 'tc_tech_start').map(e => [e.tech, e.t]);
  assert.deepStrictEqual(starts, [['wheelbarrow', 5], ['handCart', 90]]);
  assert.strictEqual(r.tcTechs.wheelbarrow, true);
  assert.strictEqual(r.tcTechs.handCart, true);
  assert.strictEqual(r.techs.wb, true);
  assert.strictEqual(r.techs.hc, true);
  assert.strictEqual(r.tcTechResearchSeconds, 130);
});

test('TC 科技：到点缺前置直接拒绝，不扣资源', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startWood: 1000,
    autoTrain: false, autoHouse: false, horizonMinutes: 1,
    ages: { castle: 0 }, ageMode: 'assume',
    tcTechPlan: [{ id: 'handCart', at: 5 }]
  });
  assert.strictEqual(r.events.some(e => e.kind === 'tc_tech_start'), false);
  assert.strictEqual(r.tcTechStates.handCart.status, 'rejected');
  assert.ok(r.events.some(e => e.kind === 'tc_tech_reject' && e.tech === 'handCart'));
  assert.strictEqual(T.frameAt(r, 0).stock.food, 1000);

  const p = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startWood: 1000,
    autoTrain: false, autoHouse: false, horizonMinutes: 1,
    ages: { castle: 0 }, ageMode: 'assume',
    tcTechPlan: [{ id: 'townPatrol', at: 5 }]
  });
  assert.strictEqual(p.events.some(e => e.kind === 'tc_tech_start'), false);
  assert.strictEqual(p.tcTechStates.townPatrol.status, 'rejected');
});

test('TC 科技：到点未到封建直接拒绝', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startWood: 1000,
    autoTrain: false, autoHouse: false, horizonMinutes: 1,
    tcTechPlan: [{ id: 'wheelbarrow', at: 5 }]
  });
  assert.strictEqual(r.events.some(e => e.kind === 'tc_tech_start'), false);
  assert.strictEqual(r.tcTechStates.wheelbarrow.status, 'rejected');
});

test('TC 科技：研究期间不能出农，下一训练槽从完成后开始', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startWood: 1000, houseCap: 10,
    autoTrain: true, autoHouse: false, horizonMinutes: 3,
    tcTechPlan: [{ id: 'loom', at: 0 }]
  });
  assert.strictEqual(r.ledger.tcTech, 25);
  assert.strictEqual(r.births.some(b => b.t >= 0 && b.t < 50), false);
  assert.ok(r.births.length && r.births[0].t === 50, '织布机完成后 25 秒才出生');
});


test('触发：旧 techPlan 字符串迁移为到达封建计划', () => {
  const tl = T.createTimeline({ techPlan: ['dba', 'gm', 'dba'] });
  assert.strictEqual(tl.techPlan.length, 2);
  assert.deepStrictEqual(tl.techPlan[0], {
    id: 'dba', trigger: 'age', start: 0, triggerAge: 'feudal'
  });
  assert.strictEqual(tl.techPlan[1].id, 'gm');
});

test('触发：精确时刻科技不满足时拒绝计划', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 0, startWood: 0,
    autoTrain: false, autoHouse: false, horizonMinutes: 1,
    ages: { feudal: 0 }, ageMode: 'assume',
    techPlan: [{ id: 'dba', trigger: 'time', start: 10 }]
  });
  const f = T.frameAt(r, 10);
  assert.strictEqual(f.techStates.dba.status, 'rejected');
  assert.ok(r.events.some(e => e.warningKind === 'plan_rejected'));
});

test('触发：点下升级的建筑与 age_start 同 tick 开工', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, autoTrain: false, autoHouse: false,
    horizonMinutes: 2, ages: { feudal: 0 }, ageMode: 'actual',
    builds: [
      ...darkBuilds(),
      {
        id: 'houseX', name: '房屋X', cost: {}, time: 1, age: 'dark',
        trigger: 'ageup', triggerAge: 'feudal', enabled: true, start: 0,
        from: 'meat', count: 1, returnTarget: 'source', kind: 'economic'
      }
    ]
  });
  const ageStart = r.events.find(e => e.kind === 'age_start' && e.age === 'feudal');
  assert.ok(ageStart);
  const buildStart = r.events.find(e => e.kind === 'build_start' && e.build === 'houseX');
  assert.ok(buildStart);
  assert.strictEqual(buildStart.t, ageStart.t);
});

test('触发：到达时代的伐木科技在实际封建完成时启动', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startWood: 500,
    autoTrain: false, autoHouse: false, horizonMinutes: 4,
    ages: { feudal: 0 }, ageMode: 'actual',
    builds: darkBuilds(),
    techPlan: [{ id: 'dba', trigger: 'age', triggerAge: 'feudal' }]
  });
  const ageDone = r.events.find(e => e.kind === 'age_complete' && e.age === 'feudal');
  const techStart = r.events.find(e => e.kind === 'tech_start' && e.tech === 'dba');
  assert.ok(ageDone);
  assert.ok(techStart);
  assert.strictEqual(techStart.start, ageDone.t);
});

test('科技树：通用科技分组与前置，缺前置时等待', () => {
  assert.strictEqual(T.RESEARCH_ORDER.length, 83);
  assert.deepStrictEqual(T.RESEARCH_GROUPS.lumber, ['dba', 'bow', 'tms']);
  assert.deepStrictEqual(T.RESEARCH_GROUPS.mill, ['collar', 'plow', 'rotation']);
  assert.deepStrictEqual(T.RESEARCH_GROUPS.mining, ['gm', 'gsm', 'sm', 'ssm']);
  assert.deepStrictEqual(T.RESEARCH_GROUPS.blacksmith.slice(0, 3), ['forging', 'ironCasting', 'blastFurnace']);
  assert.deepStrictEqual(T.RESEARCH_GROUPS.university.slice(0, 2), ['masonry', 'architecture']);
  assert.deepStrictEqual(T.RESEARCH_TECHS.bow.requires, ['dba']);
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 2000, startWood: 1000,
    autoTrain: false, autoHouse: false, horizonMinutes: 2,
    ages: { feudal: 0, castle: 0 }, ageMode: 'assume',
    builds: [prereqBuild('lumber1', '伐木场', 'dark')],
    techPlan: [{ id: 'bow', trigger: 'age', triggerAge: 'castle' }]
  });
  assert.strictEqual(r.events.some(e => e.kind === 'tech_start' && e.tech === 'bow'), false);
  assert.strictEqual(T.frameAt(r, 10).techStates.bow.status, 'requires');
  assert.ok(T.frameAt(r, 10).stock.food >= 2000);
});

test('科技树：弓锯必须等双刃斧完成，同一伐木场串行', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 2000, startWood: 2000,
    autoTrain: false, autoHouse: false, horizonMinutes: 4,
    ages: { feudal: 0, castle: 0 }, ageMode: 'assume',
    builds: [prereqBuild('lumber1', '伐木场', 'dark')],
    techPlan: [
      { id: 'dba', trigger: 'age', triggerAge: 'feudal' },
      { id: 'bow', trigger: 'age', triggerAge: 'castle' }
    ]
  });
  const dba = r.events.find(e => e.kind === 'tech_start' && e.tech === 'dba');
  const bow = r.events.find(e => e.kind === 'tech_start' && e.tech === 'bow');
  assert.ok(dba && bow);
  assert.strictEqual(bow.start, dba.end);
  assert.strictEqual(r.techs.bow, true);
});

test('科技树：马轭→重犁→轮作串行，农田容量取最高级', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 3000, startWood: 3000,
    autoTrain: false, autoHouse: false, horizonMinutes: 4,
    ages: { feudal: 0, castle: 0, imperial: 0 }, ageMode: 'assume',
    builds: [prereqBuild('mill1', '磨坊', 'dark')],
    techPlan: [
      { id: 'collar', trigger: 'age', triggerAge: 'feudal' },
      { id: 'plow', trigger: 'age', triggerAge: 'castle' },
      { id: 'rotation', trigger: 'age', triggerAge: 'imperial' }
    ]
  });
  assert.strictEqual(r.techs.collar, true);
  assert.strictEqual(r.techs.plow, true);
  assert.strictEqual(r.techs.rotation, true);
  assert.strictEqual(r.farmTech, 'rotation');
});

test('科技树：单铁匠铺让同建筑科技串行，第二项等待', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 3000, startWood: 3000,
    autoTrain: false, autoHouse: false, horizonMinutes: 3,
    ages: { feudal: 0, castle: 0 }, ageMode: 'assume',
    builds: [prereqBuild('blacksmith1', '铁匠铺', 'feudal')],
    techPlan: [
      { id: 'forging', trigger: 'age', triggerAge: 'feudal' },
      { id: 'scaleMail', trigger: 'age', triggerAge: 'feudal' }
    ]
  });
  const starts = r.events.filter(e => e.kind === 'tech_start' && e.building === 'blacksmith');
  assert.strictEqual(starts.length, 2);
  assert.ok(starts[1].start >= starts[0].end);
  assert.strictEqual(r.techs.forging, true);
  assert.strictEqual(r.techs.scaleMail, true);
});

test('科技计划：可容纳超过四项科技，旧数组仍兼容', () => {
  const r = T.createTimeline({
    techPlan: ['forging', 'scaleMail', 'chainMail', 'plateMail', 'masonry']
  });
  assert.strictEqual(r.techPlan.length, 5);
  assert.ok(r.techPlan.every(item => typeof item === 'object' && item.id));
});

test('科技边界：83 项通用科技全部启用，13 类建筑', () => {
  const active = T.RESEARCH_ORDER.filter(id => T.isTechActive(id));
  assert.strictEqual(active.length, 83);
  assert.strictEqual(T.RESEARCH_ORDER.length - active.length, 0);
  assert.strictEqual(T.RESEARCH_ACTIVE_GROUPS.length, 13);
  assert.strictEqual(T.isTechActive('conscription'), true);
  assert.strictEqual(T.RESEARCH_TECHS.conscription.deferred, undefined);
});

test('科技队列：两座同类建筑按 site 并行，任务归到不同建筑', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 3000, startWood: 3000,
    autoTrain: false, autoHouse: false, horizonMinutes: 2,
    ages: { feudal: 0, castle: 0 }, ageMode: 'assume',
    builds: [
      prereqBuild('blacksmith1', '铁匠铺一', 'feudal'),
      prereqBuild('blacksmith2', '铁匠铺二', 'feudal')
    ],
    techPlan: [
      { id: 'forging', trigger: 'age', triggerAge: 'feudal' },
      { id: 'scaleMail', trigger: 'age', triggerAge: 'feudal' }
    ]
  });
  const starts = r.events.filter(e => e.kind === 'tech_start' && e.building === 'blacksmith');
  assert.strictEqual(starts.length, 2);
  assert.strictEqual(starts[0].start, starts[1].start);
  const f = T.frameAt(r, starts[0].start);
  assert.strictEqual(f.buildingTasks.length, 2);
  assert.strictEqual(new Set(f.buildingTasks.map(task => task.siteKey)).size, 2);
});


function militaryBarracks(id = 'barracks1', name = '兵营', time = 5) {
  return {
    id, name, cost: {}, time, age: 'dark', trigger: 'time', start: 0,
    enabled: true, from: 'meat', count: 1, qty: 1, returnTarget: 'source',
    kind: 'military', visible: true, requires: []
  };
}

test('军事：兵营完成后训练民兵，扣 60F20G 并占 1 人口', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startGold: 200, startWood: 500,
    houseCap: 20, autoTrain: false, autoHouse: false,
    horizonMinutes: 2, builds: [militaryBarracks()],
    militaryPlan: [{ unit: 'militia' }]
  });
  const start = r.events.find(e => e.kind === 'unit_start');
  const end = r.events.find(e => e.kind === 'unit_complete');
  assert.ok(start && end);
  assert.strictEqual(start.t, 5);
  assert.strictEqual(start.end, 26);
  assert.deepStrictEqual(start.cost, { food: 60, wood: 0, gold: 20, stone: 0 });
  assert.ok(T.frameAt(r, 5).stock.food < 1000);
  close(T.frameAt(r, 5).stock.gold, 180, 0.01);
  assert.strictEqual(start.siteKey, 'barracks1#0');
  assert.strictEqual(T.frameAt(r, 25).units.militia, 0);
  assert.strictEqual(T.frameAt(r, 26).units.militia, 1);
  assert.strictEqual(r.militaryPop, 1);
  assert.strictEqual(r.end.pop, 4);
  assert.strictEqual(r.end.villagerPop, 3);
  assert.strictEqual(r.unitStates[0].status, 'done');
});

test('军事：没有兵营时等待，不扣资源', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startGold: 200,
    autoTrain: false, autoHouse: false, horizonMinutes: 1,
    militaryPlan: [{ unit: 'militia' }]
  });
  assert.strictEqual(r.events.some(e => e.kind === 'unit_start'), false);
  assert.strictEqual(T.frameAt(r, 0).unitStates[0].status, 'building');
  assert.strictEqual(T.frameAt(r, 0).stock.food, 1000);
});

test('军事：单兵营两个民兵串行，第二项等第一项完成', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startGold: 200, startWood: 500,
    houseCap: 20, autoTrain: false, autoHouse: false,
    horizonMinutes: 2, builds: [militaryBarracks()],
    militaryPlan: [{ unit: 'militia' }, { unit: 'militia' }]
  });
  const starts = r.events.filter(e => e.kind === 'unit_start');
  assert.strictEqual(starts.length, 2);
  assert.strictEqual(starts[0].t, 5);
  assert.strictEqual(starts[1].t, 26);
  assert.strictEqual(r.units.militia, 2);
  assert.strictEqual(r.militaryPop, 2);
  assert.strictEqual(r.end.pop, 5);
});

test('军事：两座兵营可并行训练两个民兵', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startGold: 200, startWood: 500,
    houseCap: 20, autoTrain: false, autoHouse: false,
    horizonMinutes: 2, builds: [militaryBarracks(), militaryBarracks('barracks2', '兵营二')],
    militaryPlan: [{ unit: 'militia' }, { unit: 'militia' }]
  });
  const starts = r.events.filter(e => e.kind === 'unit_start');
  assert.strictEqual(starts.length, 2);
  assert.strictEqual(starts[0].t, starts[1].t);
  assert.strictEqual(new Set(starts.map(e => e.siteKey)).size, 2);
  const f = T.frameAt(r, starts[0].t);
  assert.strictEqual(f.unitTasks.length, 2);
  assert.strictEqual(new Set(f.unitTasks.map(task => task.siteKey)).size, 2);
});

test('军事目标：3 个民兵 3:20 前，一兵营从 2:17 开始', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startGold: 200, startWood: 500,
    houseCap: 20, autoTrain: false, autoHouse: false,
    horizonMinutes: 5, builds: [militaryBarracks()],
    militaryPlan: [{ unit: 'militia', qty: 3, target: 200 }]
  });
  const starts = r.events.filter(e => e.kind === 'unit_start').map(e => e.t);
  const completes = r.events.filter(e => e.kind === 'unit_complete').map(e => e.t);
  assert.deepStrictEqual(starts, [137, 158, 179]);
  assert.deepStrictEqual(completes, [158, 179, 200]);
  const s0 = T.frameAt(r, 0).unitStates[0];
  assert.strictEqual(s0.status, 'wait_target');
  assert.strictEqual(s0.latestStart, 137);
  assert.strictEqual(s0.qty, 3);
  const s5 = T.frameAt(r, 5).unitStates[0];
  assert.strictEqual(s5.status, 'wait_target');
  assert.strictEqual(r.unitStates[0].status, 'done');
  assert.strictEqual(r.unitStates[0].produced, 3);
});

function militaryBuilding(id, name, age, time = 5) {
  return {
    id, name, cost: {}, time, age, trigger: 'time', start: 0,
    enabled: true, from: 'meat', count: 1, qty: 1, returnTarget: 'source',
    kind: 'military', visible: true, requires: []
  };
}

test('军事：五兵种使用各自建筑（兵营/靶场/马厩），均受封建门禁', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startGold: 1000, startWood: 1000,
    houseCap: 30, autoTrain: false, autoHouse: false,
    horizonMinutes: 3, ageMode: 'assume', ages: { feudal: 0, castle: 0 },
    builds: [
      militaryBarracks(),
      militaryBuilding('archery1', '靶场', 'feudal'),
      militaryBuilding('stable1', '马厩', 'feudal')
    ],
    militaryPlan: [
      { unit: 'spear', qty: 1, target: 60 },
      { unit: 'archer', qty: 1, target: 60 },
      { unit: 'skirm', qty: 1, target: 60 },
      { unit: 'scout', qty: 1, target: 60 }
    ]
  });
  const starts = r.events.filter(e => e.kind === 'unit_start');
  assert.strictEqual(starts.length, 4);
  assert.deepStrictEqual(
    Array.from(new Set(starts.map(e => e.building))).sort(),
    ['archery', 'barracks', 'stable']
  );
  assert.strictEqual(r.units.spear, 1);
  assert.strictEqual(r.units.archer, 1);
  assert.strictEqual(r.units.skirm, 1);
  assert.strictEqual(r.units.scout, 1);
  assert.strictEqual(r.militaryPop, 4);
});

test('军事：未到封建时长矛兵等待而不扣资源', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startGold: 1000, startWood: 1000,
    houseCap: 20, autoTrain: false, autoHouse: false,
    horizonMinutes: 2, ageMode: 'assume', ages: { feudal: null, castle: null },
    builds: [militaryBarracks()],
    militaryPlan: [{ unit: 'spear', qty: 1, target: 0 }]
  });
  assert.strictEqual(r.events.some(e => e.kind === 'unit_start'), false);
  assert.strictEqual(T.frameAt(r, 0).unitStates[0].status, 'age');
  assert.strictEqual(T.frameAt(r, 0).stock.food, 1000);
});

test('军事：32 个生产阶段覆盖 6 类军事建筑', () => {
  assert.strictEqual(T.MILITARY_ORDER.length, 32);
  assert.strictEqual(T.MILITARY_GROUPS.length, 6);
  const buildings = new Set(T.MILITARY_GROUPS.map(g => g.building));
  assert.deepStrictEqual([...buildings].sort(), ['archery', 'barracks', 'castle', 'monastery', 'siege', 'stable']);
  for (const id of T.MILITARY_ORDER) {
    const u = T.MILITARY_UNITS[id];
    assert.ok(u, id);
    assert.ok(buildings.has(u.building), `${id} building`);
    assert.ok(['dark', 'feudal', 'castle', 'imperial'].includes(u.age), `${id} age`);
    assert.ok(u.time > 0 && u.pop > 0, `${id} time/pop`);
  }
  assert.strictEqual(T.MILITARY_UNITS.trebuchet.building, 'castle');
  assert.strictEqual(T.MILITARY_UNITS.mangonel.building, 'siege');
  assert.strictEqual(T.MILITARY_UNITS.handcannon.age, 'imperial');
  assert.strictEqual(T.MILITARY_UNITS.champion.requiresTech, 'champion');
});

test('单位升级：研究步兵后解锁该阶段训练', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 2000, startWood: 1000, startGold: 1000,
    autoTrain: false, autoHouse: false, horizonMinutes: 4,
    ages: { feudal: 0, castle: 0 }, ageMode: 'assume',
    builds: [prereqBuild('barracks1', '兵营', 'dark')],
    techPlan: [{ id: 'maa', trigger: 'age', triggerAge: 'feudal' }],
    militaryPlan: [{ unit: 'maa', qty: 1, target: 200 }]
  });
  const techDone = r.events.find(e => e.kind === 'tech_complete' && e.tech === 'maa');
  const unitStart = r.events.find(e => e.kind === 'unit_start' && e.unit === 'maa');
  assert.ok(techDone && unitStart);
  assert.ok(unitStart.start >= techDone.t - 1);
  assert.strictEqual(r.units.maa, 1);
  assert.strictEqual(r.techs.maa, true);
});

test('单位升级：未研究步兵时不能训练步兵阶段', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 2000, startWood: 1000, startGold: 1000,
    autoTrain: false, autoHouse: false, horizonMinutes: 2,
    ages: { feudal: 0, castle: 0 }, ageMode: 'assume',
    builds: [prereqBuild('barracks1', '兵营', 'dark')],
    militaryPlan: [{ unit: 'maa', qty: 1, target: 100 }]
  });
  assert.strictEqual(r.events.some(e => e.kind === 'unit_start'), false);
  assert.strictEqual(T.frameAt(r, 90).unitStates[0].status, 'upgrade');
  assert.match(T.frameAt(r, 90).unitStates[0].label, /步兵/);
});

test('军事：攻城武器厂与城堡单位按对应建筑训练', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 3000, startWood: 3000, startGold: 3000, startStone: 3000,
    autoTrain: false, autoHouse: false, stopAtPop: 5, horizonMinutes: 5,
    ages: { feudal: 0, castle: 0 }, ageMode: 'assume',
    builds: [prereqBuild('siege1', '攻城武器厂', 'castle'), prereqBuild('castle2', '城堡', 'castle')],
    militaryPlan: [
      { id: 'mang', unit: 'mangonel', qty: 1, target: 200 },
      { id: 'treb', unit: 'trebuchet', qty: 1, target: 200 }
    ]
  });
  const starts = r.events.filter(e => e.kind === 'unit_start');
  assert.ok(starts.some(e => e.unit === 'mangonel' && e.building === 'siege'));
  assert.ok(starts.some(e => e.unit === 'trebuchet' && e.building === 'castle'));
  assert.strictEqual(T.frameAt(r, 200).units.mangonel, 1);
  assert.strictEqual(T.frameAt(r, 200).units.trebuchet, 1);
});

test('军事目标：两兵营并行 4 个民兵 1:40 前完成', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startGold: 200, startWood: 500,
    houseCap: 20, autoTrain: false, autoHouse: false,
    horizonMinutes: 4, builds: [militaryBarracks(), militaryBarracks('barracks2', '兵营二')],
    militaryPlan: [{ unit: 'militia', qty: 4, target: 100 }]
  });
  const starts = r.events.filter(e => e.kind === 'unit_start').map(e => e.t);
  const completes = r.events.filter(e => e.kind === 'unit_complete').map(e => e.t);
  assert.deepStrictEqual(starts, [58, 58, 79, 79]);
  assert.deepStrictEqual(completes, [79, 79, 100, 100]);
  assert.strictEqual(r.unitStates[0].qty, 4);
  assert.strictEqual(r.unitStates[0].status, 'done');
});

test('军事目标：4 个步弓 12:00 前完成，一靶场反推 9:40 开始', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startWood: 1000, startGold: 1000,
    houseCap: 10, autoTrain: false, autoHouse: false, horizonMinutes: 13,
    ages: { feudal: 0, castle: null, imperial: null }, ageMode: 'assume',
    builds: [prereqBuild('archery1', '靶场', 'feudal')],
    militaryPlan: [{ unit: 'archer', qty: 4, target: 720 }]
  });
  assert.strictEqual(r.units.archer, 4);
  assert.strictEqual(r.unitStates[0].status, 'done');
  assert.strictEqual(T.frameAt(r, 0).unitStates[0].latestStart, 580);
  assert.strictEqual(Math.max(...r.events.filter(e => e.kind === 'unit_complete').map(e => e.t)), 720);
});
test('资源优先级：村民训练先于经济科技占用食物', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 100, startWood: 50, startGold: 0,
    houseCap: 10, autoTrain: true, autoHouse: false, stopAtPop: 5,
    ages: { feudal: 0, castle: null, imperial: null }, ageMode: 'assume',
    builds: [prereqBuild('lumber1', '伐木场', 'dark')],
    techPlan: [{ id: 'dba', trigger: 'auto' }],
    horizonMinutes: 3
  });
  assert.strictEqual(r.births[0].t, 25);
  const techStart = r.events.find(e => e.kind === 'tech_start' && e.tech === 'dba');
  assert.ok(techStart && techStart.t > 0, '训练村民后资源不足，双刃斧不能在同一 tick 先启动');
});
test('TC 计划：到点 TC 科技前自动出农让路', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startWood: 1000,
    houseCap: 10, autoTrain: true, autoHouse: false, stopAtPop: 10,
    tcTechPlan: [{ id: 'loom', at: 50 }],
    horizonMinutes: 3
  });
  assert.strictEqual(r.ledger.tcTech, 25);
  assert.strictEqual(r.births[0].t, 25);
  assert.strictEqual(r.births.some(b => b.t > 25 && b.t < 75), false);
  assert.ok(r.births.some(b => b.t >= 75), 'TC 科技完成后恢复出农');
});
test('军事订单：从指定时刻持续训练，截止后不再开新单位', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 2000, startGold: 1000, startWood: 500,
    houseCap: 30, autoTrain: false, autoHouse: false, horizonMinutes: 4,
    builds: [militaryBarracks()],
    militaryPlan: [{ mode: 'order', unit: 'militia', start: 10, end: 100, trigger: 'time' }]
  });
  const starts = r.events.filter(e => e.kind === 'unit_start' && e.planId === 'mil1');
  assert.ok(starts.length >= 3, '订单应持续训练多个单位');
  assert.strictEqual(starts[0].t, 10);
  assert.ok(starts.every(e => e.t < 100), '截止后不应再开新单位');
  assert.ok(r.events.some(e => e.kind === 'unit_complete' && e.planId === 'mil1'));
  assert.strictEqual(T.frameAt(r, r.horizon).unitStates[0].mode, 'order');
  assert.strictEqual(T.frameAt(r, r.horizon).unitStates[0].status, 'ended');
  assert.strictEqual(r.unitStates[0].qty, null);
});

test('军事订单：目标批次优先，订单让出目标最晚开始', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 2000, startGold: 1000, startWood: 500,
    houseCap: 50, autoTrain: false, autoHouse: false, horizonMinutes: 5,
    builds: [militaryBarracks()],
    militaryPlan: [
      { id: 'order', mode: 'order', unit: 'militia', start: 0, end: 300, trigger: 'time' },
      { id: 'target', unit: 'militia', qty: 3, target: 100 }
    ]
  });
  const targetStarts = r.events.filter(e => e.kind === 'unit_start' && e.planId === 'target');
  const targetDone = r.events.filter(e => e.kind === 'unit_complete' && e.planId === 'target');
  assert.strictEqual(targetStarts.length, 3);
  assert.strictEqual(targetDone.length, 3);
  assert.ok(Math.max(...targetDone.map(e => e.t)) <= 100, '订单不得让目标批次超时');
  assert.ok(targetStarts[0].t >= 37, '订单应先让出目标最晚开始');
  assert.ok(r.events.some(e => e.kind === 'unit_start' && e.planId === 'order'), '目标完成后订单继续');
});

test('军事订单：开始时刻早于兵营完成则等待，不拒绝', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 1000, startGold: 500, startWood: 500,
    houseCap: 10, autoTrain: false, autoHouse: false, horizonMinutes: 2,
    builds: [militaryBarracks('barracks1', '兵营', 30)],
    militaryPlan: [{ mode: 'order', unit: 'militia', start: 0, end: null, trigger: 'time' }]
  });
  const starts = r.events.filter(e => e.kind === 'unit_start');
  assert.ok(starts.length >= 1);
  assert.strictEqual(starts[0].t, 30);
});

test('时间修正：单位训练乘数与征兵叠加', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 2000, startGold: 1000, startWood: 500,
    houseCap: 10, autoTrain: false, autoHouse: false, horizonMinutes: 2,
    ages: { feudal: 0, castle: 0, imperial: 0 }, ageMode: 'assume',
    builds: [militaryBarracks()],
    modifiers: { unitTrainTime: { byUnit: { militia: 0.85 }, byBuilding: { barracks: 0.9 } } },
    militaryPlan: [{ unit: 'militia' }]
  });
  const def = T.MILITARY_UNITS.militia;
  assert.strictEqual(T.unitTrainSeconds(def, r.input), Math.round(def.time * 0.85 * 0.9));
  assert.strictEqual(T.unitTrainSeconds(def, r.input, { conscription: true }), Math.round(def.time * 0.85 * 0.9 * 2 / 3));
  assert.strictEqual(T.unitTrainSeconds(T.MILITARY_UNITS.monk, {}, { conscription: true }), 51, 'conscription must not affect monks');
  const start = r.events.find(e => e.kind === 'unit_start');
  assert.ok(start);
  assert.strictEqual(start.end - start.start, Math.round(def.time * 0.85 * 0.9));
});

test('时间修正：建筑建造乘数影响完成时刻', () => {
  const base = T.simulateTimeline({
    startVillagers: 3, startFood: 500, startWood: 500, startGold: 0,
    houseCap: 5, autoTrain: false, autoHouse: false, horizonMinutes: 2,
    builds: [militaryBarracks('barracks1', '兵营', 20)]
  });
  const fast = T.simulateTimeline({
    startVillagers: 3, startFood: 500, startWood: 500, startGold: 0,
    houseCap: 5, autoTrain: false, autoHouse: false, horizonMinutes: 2,
    builds: [militaryBarracks('barracks1', '兵营', 20)],
    modifiers: { buildingTime: { byBuilding: { barracks1: 0.5 } } }
  });
  const baseDone = base.events.find(e => e.kind === 'build_done' && e.build === 'barracks1');
  const fastDone = fast.events.find(e => e.kind === 'build_done' && e.build === 'barracks1');
  assert.ok(baseDone && fastDone);
  assert.strictEqual(baseDone.t, 20);
  assert.strictEqual(fastDone.t, 10);
});

test('征兵：研究后新开军事单位训练时间缩短', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 2000, startGold: 1000, startWood: 500,
    houseCap: 10, autoTrain: false, autoHouse: false, horizonMinutes: 2,
    ages: { feudal: 0, castle: 0, imperial: 0 }, ageMode: 'assume',
    techs: { conscription: true },
    builds: [militaryBarracks()],
    militaryPlan: [{ unit: 'militia' }]
  });
  const start = r.events.find(e => e.kind === 'unit_start');
  assert.ok(start);
  assert.strictEqual(start.end - start.start, Math.round(T.MILITARY_UNITS.militia.time * 2 / 3));
});

test('征兵：城堡研究完成后新单位训练时间缩短', () => {
  const r = T.simulateTimeline({
    startVillagers: 3, startFood: 2000, startGold: 1000, startWood: 500,
    houseCap: 10, autoTrain: false, autoHouse: false, horizonMinutes: 3,
    ages: { feudal: 0, castle: 0, imperial: 0 }, ageMode: 'assume',
    builds: [prereqBuild('castle1', '城堡', 'castle'), militaryBarracks()],
    techPlan: [{ id: 'conscription', trigger: 'age', triggerAge: 'imperial' }],
    militaryPlan: [{ mode: 'order', unit: 'militia', start: 100, end: null, trigger: 'time' }]
  });
  const techDone = r.events.find(e => e.kind === 'tech_complete' && e.tech === 'conscription');
  assert.ok(techDone);
  assert.strictEqual(techDone.t, 65);
  const start = r.events.find(e => e.kind === 'unit_start' && e.planId === 'mil1');
  assert.ok(start);
  assert.strictEqual(start.t, 100);
  assert.strictEqual(start.end - start.start, Math.round(T.MILITARY_UNITS.militia.time * 2 / 3));
});

console.log(`All timeline tests passed. (${passed})`);
