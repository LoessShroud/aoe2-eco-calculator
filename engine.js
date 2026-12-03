/* ============================================================
 * AoE2 DE 经济调配计算器 — 纯计算引擎
 * 无 DOM 依赖；浏览器与 Node 均可运行。
 * ============================================================ */
'use strict';

const RESOURCES = ['food', 'wood', 'gold', 'stone'];
const RES_KEY = { food: 'f', wood: 'w', gold: 'g', stone: 's' };

const RESOURCE_INFO = {
  food:  { name: '食物', color: '#d96b5b', icon: 'food' },
  wood:  { name: '木材', color: '#7fa86a', icon: 'wood' },
  gold:  { name: '黄金', color: '#e3b74f', icon: 'gold' },
  stone: { name: '石头', color: '#93a7b4', icon: 'stone' }
};

/* 基础采集率：资源/秒，DE 社区实测值（理想站位、无往返损耗）。
 * 来源：AOE2DE 攻略wiki「資源を集める効率の比較」；农田与搬运档位
 * 已用游戏内 tooltip（tooltips for traditional chinese 模组）校对。 */
const FOOD_SOURCES = {
  farm:    { name: '农田',   rate: 18.5 / 60 },
  berries: { name: '浆果',   rate: 0.313 },
  sheep:   { name: '羊',     rate: 0.333 },
  hunt:    { name: '狩猎',   rate: 0.410 },
  fish:    { name: '渔场',   rate: 0.433 }
};

const BASE_RATES = {
  wood:  0.394,
  gold:  0.382,
  stone: 0.361
};

/* 农田食物容量（决定补种木材流量） */
const FARM_CAPACITY = {
  none:     175,
  collar:   250,
  plow:     375,
  rotation: 550
};

const FARM_TECH_NAMES = {
  none: '无',
  collar: '马轭',
  plow: '重犁',
  rotation: '轮作'
};

/* 采集科技。木材/黄金/石头科技为乘算；独轮手推车/手推车为近似搬运增益。 */
const TECHS = {
  dba:  { name: '双刃斧',       res: 'wood',  mult: 1.20, age: 2, cost: { f: 100, w: 50 },  desc: '木材采集 +20%' },
  bow:  { name: '弓锯',         res: 'wood',  mult: 1.20, age: 3, cost: { f: 150, w: 100 }, desc: '木材采集 +20%' },
  tms:  { name: '双人锯',       res: 'wood',  mult: 1.10, age: 4, cost: { f: 300, w: 200 }, desc: '木材采集 +10%' },
  gm:   { name: '金矿开采',     res: 'gold',  mult: 1.15, age: 2, cost: { f: 100, w: 75 },  desc: '黄金采集 +15%' },
  gsm:  { name: '金矿竖井开采',   res: 'gold',  mult: 1.15, age: 3, cost: { f: 175, w: 75 },  desc: '黄金采集 +15%' },
  sm:   { name: '石矿开采',     res: 'stone', mult: 1.15, age: 2, cost: { f: 100, w: 75 },  desc: '石头采集 +15%' },
  ssm:  { name: '石矿竖井开采',   res: 'stone', mult: 1.15, age: 3, cost: { f: 175, w: 75 },  desc: '石头采集 +15%' },
  wb:   { name: '独轮手推车',     res: 'carry', age: 2, cost: { f: 175, w: 50 },  carryOther: 1.05, carryFarm: 20.6 / 18.5, desc: '移动 +10%，携带 +25%（农田 18.5→20.6/分；其他 ×1.05 近似）' },
  hc:   { name: '手推车',       res: 'carry', age: 3, cost: { f: 300, w: 200 }, carryOther: 1.10, carryFarm: 23.2 / 18.5, desc: '移动 +10%，携带 +50%（农田 18.5→23.2/分；其他 ×1.10 近似）' }
};

/* 单位数据：通用 DE 数据，未计文明加成。
 * 同一升级线若成本/训练时间相同，则合并为一条，便于配平。 */
const UNITS = [
  { id: 'infantry',   name: '步兵（民兵系）', building: 'barracks',  age: 1, cost: { f: 60, g: 20 }, time: 21, note: '民兵→冠军剑士，成本/时间相同' },
  { id: 'spear',      name: '长矛兵系',       building: 'barracks',  age: 2, cost: { f: 35, w: 25 }, time: 22, note: '长矛兵→长戟兵' },
  { id: 'archer',     name: '步弓手',         building: 'range',     age: 2, cost: { w: 25, g: 45 }, time: 35, note: '未升级射程/弩手' },
  { id: 'xbow',       name: '弩手 / 劲弩手',  building: 'range',     age: 3, cost: { w: 25, g: 45 }, time: 27, note: '升级后训练更快' },
  { id: 'skirm',      name: '掷矛手',         building: 'range',     age: 2, cost: { f: 25, w: 35 }, time: 26, note: '基础掷矛手' },
  { id: 'eskirm',     name: '精锐掷矛手',     building: 'range',     age: 3, cost: { f: 25, w: 35 }, time: 22, note: '掷矛手升级' },
  { id: 'cavarcher',  name: '骑射手',         building: 'range',     age: 3, cost: { w: 40, g: 60 }, time: 37, note: '' },
  { id: 'hcavarcher', name: '重装骑射手',     building: 'range',     age: 4, cost: { w: 40, g: 60 }, time: 30, note: '' },
  { id: 'handcannon', name: '火枪手',         building: 'range',     age: 4, cost: { f: 45, g: 65 }, time: 34, note: '' },
  { id: 'scout',      name: '斥候骑兵系',     building: 'stable',    age: 2, cost: { f: 80 }, time: 30, note: '斥候→轻型骑兵→翼骑兵' },
  { id: 'knight',     name: '骑士系',         building: 'stable',    age: 3, cost: { f: 60, g: 75 }, time: 30, note: '骑士→重装骑士→游侠' },
  { id: 'mangonel',   name: '投石车系',       building: 'siege',     age: 3, cost: { w: 160, g: 135 }, time: 46, note: '轻型/中型/重型投石车' },
  { id: 'scorpion',   name: '弩炮',           building: 'siege',     age: 3, cost: { w: 75, g: 75 }, time: 30, note: '' },
  { id: 'ram',        name: '攻城锤系',       building: 'siege',     age: 3, cost: { w: 160, g: 75 }, time: 36, note: '攻城锤→重型冲车' },
  { id: 'monk',       name: '僧侣',           building: 'monastery', age: 3, cost: { g: 100 }, time: 51, note: '' },
  { id: 'trebuchet',  name: '巨型投石机',     building: 'castle',    age: 3, cost: { w: 200, g: 200 }, time: 50, note: '' },
  { id: 'bombard',    name: '火炮',           building: 'siege',     age: 4, cost: { w: 225, g: 225 }, time: 56, note: '' }
];

const BUILDINGS = {
  barracks:  { name: '兵营',       age: 2, units: ['infantry', 'spear'] },
  range:     { name: '靶场',       age: 2, units: ['archer', 'xbow', 'skirm', 'eskirm', 'cavarcher', 'hcavarcher', 'handcannon'] },
  stable:    { name: '马厩',       age: 2, units: ['scout', 'knight'] },
  siege:     { name: '攻城武器厂', age: 3, units: ['mangonel', 'scorpion', 'ram', 'bombard'] },
  monastery: { name: '修道院',     age: 3, units: ['monk'] },
  castle:    { name: '城堡',       age: 3, units: ['trebuchet'] }
};

/* 时间预测目标：时代、建筑、经济科技。 */
const TARGETS = [
  { id: 'feudal',    group: '时代升级', name: '封建时代',   cost: { f: 500 } },
  { id: 'castle',    group: '时代升级', name: '城堡时代',   cost: { f: 800, g: 200 } },
  { id: 'imperial',  group: '时代升级', name: '帝国时代',   cost: { f: 1000, g: 800 } },

  { id: 'barracks',  group: '建筑', name: '兵营',         cost: { w: 175 } },
  { id: 'range',     group: '建筑', name: '靶场',         cost: { w: 175 } },
  { id: 'stable',    group: '建筑', name: '马厩',         cost: { w: 175 } },
  { id: 'siege',     group: '建筑', name: '攻城武器厂',   cost: { w: 200 } },
  { id: 'blacksmith',group: '建筑', name: '铁匠铺',       cost: { w: 150 } },
  { id: 'market',    group: '建筑', name: '市场',         cost: { w: 175 } },
  { id: 'university',group: '建筑', name: '大学',         cost: { w: 200 } },
  { id: 'monastery', group: '建筑', name: '修道院',       cost: { w: 175 } },
  { id: 'castleB',   group: '建筑', name: '城堡',         cost: { s: 650 } },
  { id: 'tc',        group: '建筑', name: '城镇中心',     cost: { w: 275, s: 100 } },
  { id: 'house',     group: '建筑', name: '房屋',         cost: { w: 25 } },
  { id: 'farm',      group: '建筑', name: '农田',         cost: { w: 60 } },
  { id: 'lumber',    group: '建筑', name: '伐木场',       cost: { w: 100 } },
  { id: 'mining',    group: '建筑', name: '采矿场',       cost: { w: 100 } },
  { id: 'mill',      group: '建筑', name: '磨坊',         cost: { w: 100 } },

  { id: 'dba',       group: '经济科技', name: '双刃斧',     cost: { f: 100, w: 50 } },
  { id: 'bow',       group: '经济科技', name: '弓锯',       cost: { f: 150, w: 100 } },
  { id: 'tms',       group: '经济科技', name: '双人锯',     cost: { f: 300, w: 200 } },
  { id: 'gm',        group: '经济科技', name: '金矿开采',     cost: { f: 100, w: 75 } },
  { id: 'gsm',       group: '经济科技', name: '金矿竖井开采',   cost: { f: 175, w: 75 } },
  { id: 'sm',        group: '经济科技', name: '石矿开采',     cost: { f: 100, w: 75 } },
  { id: 'ssm',       group: '经济科技', name: '石矿竖井开采',   cost: { f: 175, w: 75 } },
  { id: 'wb',        group: '经济科技', name: '独轮手推车',     cost: { f: 175, w: 50 } },
  { id: 'hc',        group: '经济科技', name: '手推车',       cost: { f: 300, w: 200 } },
  { id: 'collar',    group: '经济科技', name: '马轭',       cost: { f: 75, w: 75 } },
  { id: 'plow',      group: '经济科技', name: '重犁',       cost: { f: 125, w: 125 } },
  { id: 'rotation',  group: '经济科技', name: '轮作',       cost: { f: 250, w: 250 } }
];

const DEFAULT_STATE = {
  version: 1,
  total: 30,
  age: 3,
  foodSource: 'farm',
  efficiency: 0.90,
  farmTech: 'collar',
  techs: { dba: true, bow: false, tms: false, gm: true, gsm: false, sm: false, ssm: false, wb: true, hc: false },
  alloc: { food: 10, wood: 10, gold: 8, stone: 0, other: 2 },
  trainVillagers: true,
  tcs: 1,
  production: [],
  includeHousing: true,
  includeFarmReseed: true,
  targetId: 'castle',
  stock: { food: 0, wood: 0, gold: 0, stone: 0 },
  curveMinutes: 20,
  pauseMilitary: false,
  pauseVillagers: false,
  surplusRes: 'wood'
};

const PRESETS = {
  archer: {
    label: '23p 弓兵压制',
    note: '23 人口封建双靶场：7 田 / 8 木 / 8 金。检验黄金能否支撑 2 靶场持续出弓。',
    state: {
      total: 23, age: 2, foodSource: 'farm', efficiency: 0.90, farmTech: 'none',
      techs: { dba: true, bow: false, tms: false, gm: false, gsm: false, sm: false, ssm: false, wb: false, hc: false },
      alloc: { food: 7, wood: 8, gold: 8, stone: 0, other: 0 },
      trainVillagers: false, tcs: 1,
      production: [{ building: 'range', unit: 'archer', count: 2 }],
      includeHousing: false, includeFarmReseed: true,
      targetId: 'castle', stock: { food: 0, wood: 0, gold: 0, stone: 0 }
    }
  },
  scout: {
    label: '22p 斥候快攻',
    note: '22 人口停农，1 马厩持续斥候：11 田 / 7 木 / 2 金，另留 2 人建造与赶路。',
    state: {
      total: 22, age: 2, foodSource: 'farm', efficiency: 0.90, farmTech: 'none',
      techs: { dba: true, bow: false, tms: false, gm: false, gsm: false, sm: false, ssm: false, wb: false, hc: false },
      alloc: { food: 11, wood: 7, gold: 2, stone: 0, other: 2 },
      trainVillagers: false, tcs: 1,
      production: [{ building: 'stable', unit: 'scout', count: 1 }],
      includeHousing: false, includeFarmReseed: true,
      targetId: 'castle', stock: { food: 0, wood: 0, gold: 0, stone: 0 }
    }
  },
  fastcastle: {
    label: '28+2 直城',
    note: '30 人口直城：14 田 / 10 木 / 6 金，停农停兵，目标城堡时代（800F 200G）。',
    state: {
      total: 30, age: 2, foodSource: 'farm', efficiency: 0.90, farmTech: 'none',
      techs: { dba: true, bow: false, tms: false, gm: false, gsm: false, sm: false, ssm: false, wb: false, hc: false },
      alloc: { food: 14, wood: 10, gold: 6, stone: 0, other: 0 },
      trainVillagers: false, tcs: 1,
      production: [],
      includeHousing: false, includeFarmReseed: true,
      targetId: 'castle', stock: { food: 0, wood: 0, gold: 0, stone: 0 }
    }
  },
  boom: {
    label: '3TC 发育',
    note: '60 人口 3TC 发育：24 田 / 24 木 / 8 金，持续出农并计入住房与农田补种。',
    state: {
      total: 60, age: 3, foodSource: 'farm', efficiency: 0.90, farmTech: 'collar',
      techs: { dba: true, bow: true, tms: false, gm: true, gsm: false, sm: false, ssm: false, wb: true, hc: false },
      alloc: { food: 24, wood: 24, gold: 8, stone: 0, other: 4 },
      trainVillagers: true, tcs: 3,
      production: [],
      includeHousing: true, includeFarmReseed: true,
      targetId: 'imperial', stock: { food: 0, wood: 0, gold: 0, stone: 0 }
    }
  },
  knight: {
    label: '40p 骑士+弩手',
    note: '40 人口 1 马厩 + 1 靶场 + 1TC 出农：14 田 / 8 木 / 14 金，检验食物与黄金双线。',
    state: {
      total: 40, age: 3, foodSource: 'farm', efficiency: 0.90, farmTech: 'collar',
      techs: { dba: true, bow: true, tms: false, gm: true, gsm: false, sm: false, ssm: false, wb: true, hc: false },
      alloc: { food: 14, wood: 8, gold: 14, stone: 0, other: 4 },
      trainVillagers: true, tcs: 1,
      production: [
        { building: 'stable', unit: 'knight', count: 1 },
        { building: 'range', unit: 'xbow', count: 1 }
      ],
      includeHousing: true, includeFarmReseed: true,
      targetId: 'imperial', stock: { food: 0, wood: 0, gold: 0, stone: 0 }
    }
  }
};

/* ---------- 工具函数 ---------- */

function clamp(n, min, max) {
  n = Number(n);
  if (!isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function sumResources(obj) {
  return RESOURCES.reduce((sum, r) => sum + (Number(obj[r]) || 0), 0);
}

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function getUnit(id) {
  return UNITS.find(u => u.id === id) || null;
}

function getTarget(id) {
  return TARGETS.find(t => t.id === id) || TARGETS.find(t => t.id === 'castle');
}

function unitsForBuilding(buildingId, age) {
  const building = BUILDINGS[buildingId];
  if (!building) return [];
  return building.units
    .map(getUnit)
    .filter(u => u && u.age <= age);
}

function buildingAvailable(buildingId, age) {
  const building = BUILDINGS[buildingId];
  return !!building && building.age <= age;
}

/* ---------- 状态构造与校验 ---------- */

function createState(patch = {}) {
  const base = clone(DEFAULT_STATE);
  // 显式传入 techs 时，未列出的科技视为关闭，避免隐藏加成。
  const techBase = patch.techs
    ? Object.fromEntries(Object.keys(TECHS).map(id => [id, false]))
    : base.techs;
  const merged = {
    ...base,
    ...patch,
    alloc: { ...base.alloc, ...(patch.alloc || {}) },
    stock: { ...base.stock, ...(patch.stock || {}) },
    techs: { ...techBase, ...(patch.techs || {}) },
    production: (patch.production || base.production).map(p => ({ ...p }))
  };
  merged.version = 1;
  merged.total = Math.round(clamp(merged.total, 0, 200));
  merged.age = Math.round(clamp(merged.age, 1, 4));
  merged.efficiency = clamp(merged.efficiency, 0.60, 1.10);
  merged.tcs = Math.round(clamp(merged.tcs, 1, 4));
  merged.farmTech = FARM_CAPACITY[merged.farmTech] ? merged.farmTech : 'none';
  merged.foodSource = FOOD_SOURCES[merged.foodSource] ? merged.foodSource : 'farm';
  merged.surplusRes = RESOURCES.includes(merged.surplusRes) ? merged.surplusRes : 'wood';
  merged.targetId = getTarget(merged.targetId).id;

  merged.alloc = {
    food:  Math.round(clamp(merged.alloc.food, 0, 200)),
    wood:  Math.round(clamp(merged.alloc.wood, 0, 200)),
    gold:  Math.round(clamp(merged.alloc.gold, 0, 200)),
    stone: Math.round(clamp(merged.alloc.stone, 0, 200)),
    other: Math.round(clamp(merged.alloc.other, 0, 200))
  };
  merged.stock = {
    food:  Math.max(0, Number(merged.stock.food) || 0),
    wood:  Math.max(0, Number(merged.stock.wood) || 0),
    gold:  Math.max(0, Number(merged.stock.gold) || 0),
    stone: Math.max(0, Number(merged.stock.stone) || 0)
  };
  merged.curveMinutes = Math.round(clamp(Number(merged.curveMinutes) || 20, 5, 60));

  // 清理超出当前时代的经济科技
  Object.keys(TECHS).forEach(id => {
    if (!TECHS[id] || merged.techs[id] !== true) {
      merged.techs[id] = false;
    } else if (TECHS[id].age > merged.age) {
      merged.techs[id] = false;
    }
  });

  merged.production = merged.production
    .filter(line => line && BUILDINGS[line.building])
    .map(line => {
      const building = BUILDINGS[line.building];
      const unit = getUnit(line.unit);
      const fallback = unitsForBuilding(line.building, merged.age)[0];
      const validUnit = unit && building.units.includes(unit.id) && unit.age <= merged.age
        ? unit
        : fallback;
      return {
        building: line.building,
        unit: validUnit ? validUnit.id : null,
        count: Math.round(clamp(line.count, 1, 8))
      };
    })
    .filter(line => line.unit);

  if (!merged.includeHousing) merged.includeHousing = false;
  if (!merged.includeFarmReseed) merged.includeFarmReseed = false;
  if (!merged.trainVillagers) merged.trainVillagers = false;
  if (!merged.pauseMilitary) merged.pauseMilitary = false;
  if (!merged.pauseVillagers) merged.pauseVillagers = false;

  return merged;
}

/* ---------- 采集率 ---------- */

function getTechMultipliers(state) {
  let wood = 1, gold = 1, stone = 1;
  let carryOther = 1, carryFarm = 1;

  if (state.techs.dba) wood *= TECHS.dba.mult;
  if (state.techs.bow) wood *= TECHS.bow.mult;
  if (state.techs.tms) wood *= TECHS.tms.mult;
  if (state.techs.gm) gold *= TECHS.gm.mult;
  if (state.techs.gsm) gold *= TECHS.gsm.mult;
  if (state.techs.sm) stone *= TECHS.sm.mult;
  if (state.techs.ssm) stone *= TECHS.ssm.mult;

  // 独轮手推车与手推车不叠加，取更高档
  if (state.techs.wb) {
    carryOther = Math.max(carryOther, TECHS.wb.carryOther);
    carryFarm = Math.max(carryFarm, TECHS.wb.carryFarm);
  }
  if (state.techs.hc) {
    carryOther = Math.max(carryOther, TECHS.hc.carryOther);
    carryFarm = Math.max(carryFarm, TECHS.hc.carryFarm);
  }

  const foodCarry = state.foodSource === 'farm' ? carryFarm : carryOther;

  return {
    food: foodCarry,
    wood: wood * carryOther,
    gold: gold * carryOther,
    stone: stone * carryOther,
    raw: { wood, gold, stone, carryOther, carryFarm },
    efficiency: state.efficiency
  };
}

function getEffectiveRates(state) {
  const m = getTechMultipliers(state);
  const eff = state.efficiency;
  return {
    food:  (FOOD_SOURCES[state.foodSource] || FOOD_SOURCES.farm).rate * m.food * eff,
    wood:  BASE_RATES.wood  * m.wood  * eff,
    gold:  BASE_RATES.gold  * m.gold  * eff,
    stone: BASE_RATES.stone * m.stone * eff
  };
}

function getSupply(state) {
  const rates = getEffectiveRates(state);
  const supply = {};
  RESOURCES.forEach(r => { supply[r] = (Number(state.alloc[r]) || 0) * rates[r]; });
  return supply;
}

/* ---------- 需求 ---------- */

function getMilitaryDemand(state) {
  const demand = { food: 0, wood: 0, gold: 0, stone: 0 };
  let unitsPerSec = 0;
  const lines = [];

  if (state.age < 2) {
    return { demand, unitsPerSec, lines };
  }

  state.production.forEach(line => {
    const unit = getUnit(line.unit);
    const building = BUILDINGS[line.building];
    if (!unit || !building) return;
    if (unit.age > state.age || building.age > state.age) return;
    const count = clamp(line.count, 0, 8);
    if (count <= 0) return;
    const perSec = count / unit.time;
    unitsPerSec += perSec;
    const lineDemand = {};
    RESOURCES.forEach(r => {
      const c = unit.cost[RES_KEY[r]] || 0;
      demand[r] += c * perSec;
      lineDemand[r] = c * perSec;
    });
    lines.push({ unit, building, count, perSec, demand: lineDemand });
  });

  return { demand, unitsPerSec, lines };
}

function getDemand(state, opts = {}) {
  const skipMilitary = !!opts.skipMilitary;
  const skipVillagers = !!opts.skipVillagers;
  const supply = getSupply(state);

  const military = skipMilitary
    ? { demand: { food: 0, wood: 0, gold: 0, stone: 0 }, unitsPerSec: 0, lines: [] }
    : getMilitaryDemand(state);

  const villagerPerSec = (state.trainVillagers && !skipVillagers) ? state.tcs / 25 : 0; // 1 村民 / 25 秒
  const villagerFood = villagerPerSec * 50;
  const villagerUnitsPerSec = skipVillagers ? 0 : (state.trainVillagers ? state.tcs / 25 : 0);

  const unitsPerSec = military.unitsPerSec + villagerUnitsPerSec;
  const housingWood = state.includeHousing ? unitsPerSec * 5 : 0; // 25W / 5 人口 = 5W / 单位

  const farmReseedWood = (state.includeFarmReseed && state.foodSource === 'farm')
    ? supply.food * 60 / (FARM_CAPACITY[state.farmTech] || FARM_CAPACITY.none)
    : 0;

  const demand = {
    food:  villagerFood + military.demand.food,
    wood:  military.demand.wood + housingWood + farmReseedWood,
    gold:  military.demand.gold,
    stone: military.demand.stone
  };

  return {
    demand,
    supply,
    villagerPerSec,
    military,
    parts: {
      villagerFood,
      military: military.demand,
      housingWood,
      farmReseedWood
    }
  };
}

/* ---------- 收支结算 ---------- */

function getBalance(state) {
  const supply = getSupply(state);
  const demandInfo = getDemand(state);
  const demand = demandInfo.demand;
  const rates = getEffectiveRates(state);
  const net = {};
  const need = {};
  const delta = {};

  RESOURCES.forEach(r => {
    net[r] = supply[r] - demand[r];
    need[r] = rates[r] > 0 ? demand[r] / rates[r] : 0;
    delta[r] = (Number(state.alloc[r]) || 0) - need[r];
  });

  const available = Math.max(0, state.total - (Number(state.alloc.other) || 0));
  const totalNeed = RESOURCES.reduce((sum, r) => sum + need[r], 0);
  const gap = Math.max(0, totalNeed - available);
  const allocated = sumResources(state.alloc);
  const overAllocated = allocated > state.total;
  const totalDemand = RESOURCES.reduce((sum, r) => sum + demand[r], 0);
  const totalSupply = RESOURCES.reduce((sum, r) => sum + supply[r], 0);

  return {
    supply, demand, net, need, delta,
    rates, demandInfo,
    available, totalNeed, gap, totalDemand, totalSupply,
    allocated, overAllocated,
    feasible: totalNeed <= available + 1e-9,
    hasDemand: totalDemand > 1e-9
  };
}

/* ---------- 自动调配 ---------- */

function largestRemainderAllocate(values, targetTotal) {
  const total = Math.max(0, Math.floor(targetTotal));
  if (total <= 0) return values.map(() => 0);
  const sumValues = values.reduce((a, b) => a + b, 0);
  if (sumValues <= 0) {
    const out = values.map(() => 0);
    out[0] = total;
    return out;
  }
  const scaled = values.map(v => v * total / sumValues);
  const out = scaled.map(v => Math.floor(v + 1e-9));
  let used = out.reduce((a, b) => a + b, 0);
  let left = total - used;
  const order = scaled
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < order.length && left > 0; k++) {
    out[order[k].i] += 1;
    left -= 1;
  }
  // 浮点极端情况下再补
  let i = 0;
  while (left > 0) { out[i % out.length] += 1; left -= 1; i++; }
  return out;
}

function autoAllocate(state) {
  const bal = getBalance(state);
  const total = state.total;
  const other = Math.min(Math.max(0, Math.round(state.alloc.other)), total);
  const available = Math.max(0, total - other);
  const need = RESOURCES.map(r => bal.need[r]);
  const sumNeed = need.reduce((a, b) => a + b, 0);
  let values;

  if (sumNeed <= 1e-9) {
    values = RESOURCES.map(() => 0);
    const idx = RESOURCES.indexOf(state.surplusRes);
    values[idx >= 0 ? idx : 1] = available;
  } else if (sumNeed <= available + 1e-9) {
    // 先满足整数部分，再按小数余数补足；最后把富余投入指定资源
    values = need.map(v => Math.floor(v + 1e-9));
    let used = values.reduce((a, b) => a + b, 0);
    let left = available - used;
    const order = need
      .map((v, i) => ({ i, frac: v - Math.floor(v), ceil: Math.ceil(v - 1e-9) }))
      .sort((a, b) => b.frac - a.frac);
    for (const item of order) {
      if (left <= 0) break;
      if (values[item.i] < item.ceil) {
        values[item.i] += 1;
        left -= 1;
      }
    }
    if (left > 0) {
      const idx = RESOURCES.indexOf(state.surplusRes);
      values[idx >= 0 ? idx : 1] += left;
      left = 0;
    }
  } else {
    values = largestRemainderAllocate(need, available);
  }

  const alloc = { food: 0, wood: 0, gold: 0, stone: 0, other };
  RESOURCES.forEach((r, i) => { alloc[r] = values[i]; });
  return alloc;
}

/* 总人口变化后压缩分配，保持比例；优先压缩“其他”。 */
function fitAllocation(state) {
  const total = state.total;
  const other = Math.min(Math.max(0, Math.round(state.alloc.other)), total);
  const gather = RESOURCES.map(r => Math.max(0, Math.round(state.alloc[r])));
  let gatherSum = gather.reduce((a, b) => a + b, 0);
  let sum = gatherSum + other;
  if (sum <= total) {
    return { food: gather[0], wood: gather[1], gold: gather[2], stone: gather[3], other };
  }

  let excess = sum - total;
  const cutOther = Math.min(other, excess);
  const newOther = other - cutOther;
  excess -= cutOther;
  if (excess <= 0) {
    return { food: gather[0], wood: gather[1], gold: gather[2], stone: gather[3], other: newOther };
  }

  const targetGather = Math.max(0, gatherSum - excess);
  const scaled = largestRemainderAllocate(gather, targetGather);
  return {
    food: scaled[0], wood: scaled[1], gold: scaled[2], stone: scaled[3],
    other: newOther
  };
}

/* ---------- 时间预测 ---------- */

function calcEta(state, targetId, stock, opts = {}) {
  const target = getTarget(targetId);
  const demandInfo = getDemand(state, {
    skipMilitary: !!opts.pauseMilitary,
    skipVillagers: !!opts.pauseVillagers
  });
  const supply = getSupply(state);
  const net = {};
  RESOURCES.forEach(r => { net[r] = supply[r] - demandInfo.demand[r]; });

  const parts = {};
  let eta = 0;
  let bottleneck = null;
  RESOURCES.forEach(r => {
    const need = Math.max(0, (target.cost[RES_KEY[r]] || 0) - (Number(stock[r]) || 0));
    let time = 0;
    if (need > 1e-9) {
      time = net[r] > 1e-9 ? need / net[r] : Infinity;
    }
    parts[r] = { need, net: net[r], time };
    if (time > eta) {
      eta = time;
      bottleneck = r;
    }
  });

  return {
    target, eta, bottleneck, parts, net,
    demand: demandInfo.demand,
    allAffordable: eta <= 0
  };
}

/* ---------- 资源曲线：当前快照的线性外推 ---------- */

function projectStock(state, opts = {}) {
  const minutes = clamp(Number(opts.minutes) || 20, 1, 60);
  const step = clamp(Number(opts.step) || 30, 5, 120);
  const stock = { ...(state.stock || {}), ...(opts.stock || {}) };
  const bal = getBalance(state);
  const series = {};
  const allValues = [0];

  RESOURCES.forEach(r => {
    const start = Math.max(0, Number(stock[r]) || 0);
    const rate = Number(bal.net[r]) || 0;
    const end = start + rate * minutes * 60;
    const zeroAt = rate < -1e-9
      ? (start <= 0 ? 0 : start / -rate)
      : Infinity;
    const points = [];
    for (let t = 0; t < minutes * 60 - 1e-9; t += step) {
      points.push({ t, value: start + rate * t });
    }
    points.push({ t: minutes * 60, value: end });
    points.forEach(p => allValues.push(p.value));
    series[r] = { start, rate, end, zeroAt, points };
  });

  return {
    minutes,
    step,
    balance: bal,
    series,
    min: Math.min(...allValues),
    max: Math.max(...allValues)
  };
}

function formatDuration(seconds) {
  if (!isFinite(seconds)) return '不可达';
  if (seconds <= 0.5) return '0:00';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatSigned(n, digits = 1) {
  const v = Number(n) || 0;
  const sign = v > 1e-9 ? '+' : (v < -1e-9 ? '−' : '');
  return sign + Math.abs(v).toFixed(digits);
}

/* ---------- 导出 ---------- */

const EcoEngine = {
  RESOURCES, RES_KEY, RESOURCE_INFO, FOOD_SOURCES, BASE_RATES, FARM_CAPACITY, FARM_TECH_NAMES,
  TECHS, UNITS, BUILDINGS, TARGETS, DEFAULT_STATE, PRESETS,
  createState, clone, clamp, getUnit, getTarget, unitsForBuilding, buildingAvailable,
  getTechMultipliers, getEffectiveRates, getSupply,
  getMilitaryDemand, getDemand, getBalance,
  autoAllocate, fitAllocation, largestRemainderAllocate,
  calcEta, projectStock, formatDuration, formatSigned
};

if (typeof window !== 'undefined') window.EcoEngine = EcoEngine;
if (typeof module !== 'undefined' && module.exports) module.exports = EcoEngine;
