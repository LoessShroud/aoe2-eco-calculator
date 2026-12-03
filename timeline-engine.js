/* ============================================================
 * AoE2 DE 经济调配计算器 — 开局时间轴引擎
 *
 * 只做「快照之后」的第一步：
 *   池账本 + TC 出农 + 抽调 + 有限采集点耗尽 + 自动房屋 + 建筑计划
 *   + 可选实际升时代（黑暗→封建 500F/130s，占用 TC）
 *
 * 不包含：科技研究、城堡以上升时代的 UI 与前置校验、军事生产。
 * 这些留给后续施工顺序，不要在 UI 里假装已经支持。
 * ============================================================ */
'use strict';

(function () {

const EcoEngine = (typeof window !== 'undefined' && window.EcoEngine)
  ? window.EcoEngine
  : require('./engine.js');

const RESOURCES = EcoEngine.RESOURCES;
const FOOD_SOURCES = EcoEngine.FOOD_SOURCES;
const BASE_RATES = EcoEngine.BASE_RATES;
const FARM_CAPACITY = EcoEngine.FARM_CAPACITY;
const TECHS = EcoEngine.TECHS;

const VILL_COST = 50;
const VILL_TIME = 25;
const HOUSE_COST = 25;
const HOUSE_TIME = 25;
const FARM_COST = 60;
const FARM_TIME = 8;

/* 时代升级：标准数据（无文明加成）。 */
const AGE_DEFS = {
  feudal: { name: '封建时代', cost: { food: 500 }, time: 130 },
  castle: { name: '城堡时代', cost: { food: 800, gold: 200 }, time: 160 },
  imperial: { name: '帝王时代', cost: { food: 1000, gold: 800 }, time: 190 }
};
const AGE_RANK = { dark: 1, feudal: 2, castle: 3, imperial: 4 };
const NEXT_AGE = { dark: 'feudal', feudal: 'castle', castle: 'imperial' };
/* 升时代前置：上一时代的建筑数量。房屋/城墙/塔等不算。 */
const AGE_PREREQ = {
  feudal: { label: '黑暗时代建筑', need: 2, types: ['lumber', 'mining', 'mill', 'dock', 'barracks'] },
  castle: { label: '封建时代建筑', need: 2, types: ['archery', 'stable', 'blacksmith', 'market'] },
  imperial: { label: '城堡时代建筑', need: 2, types: ['castle', 'university', 'siege', 'monastery'], orCastle: true }
};

const POOL_DEFS = {
  meat: {
    id: 'meat', name: '肉（羊+鹿+猪）', short: '肉', kind: 'food', source: 'meat',
    finite: true, perUnit: 1, color: '#b97855', order: 1
  },
  sheep: {
    id: 'sheep', name: '羊', short: '羊', kind: 'food', source: 'sheep',
    finite: true, perUnit: 100, color: '#d8a15b', order: 1, configOnly: true
  },
  berries: {
    id: 'berries', name: '浆果', short: '果', kind: 'food', source: 'berries',
    finite: true, perUnit: 125, color: '#b97086', order: 2
  },
  hunt: {
    id: 'hunt', name: '猎（鹿+猪）', short: '猎', kind: 'food', source: 'hunt',
    finite: true, perUnit: 1, color: '#a77b57', order: 3, configOnly: true
  },
  deer: {
    id: 'deer', name: '鹿', short: '鹿', kind: 'food', source: 'hunt',
    finite: true, perUnit: 100, color: '#a77b57', order: 3, configOnly: true
  },
  boar: {
    id: 'boar', name: '野猪', short: '猪', kind: 'food', source: 'hunt',
    finite: true, perUnit: 340, color: '#8c5a45', order: 4, configOnly: true
  },
  farm: {
    id: 'farm', name: '农田', short: '田', kind: 'food', source: 'farm',
    finite: false, color: '#d96b5b', order: 5
  },
  wood: {
    id: 'wood', name: '木材', short: '木', kind: 'wood', source: 'wood',
    finite: false, color: '#7fa86a', order: 6
  },
  gold: {
    id: 'gold', name: '黄金', short: '金', kind: 'gold', source: 'gold',
    finite: false, color: '#e3b74f', order: 7
  },
  stone: {
    id: 'stone', name: '石头', short: '石', kind: 'stone', source: 'stone',
    finite: false, color: '#93a7b4', order: 8
  },
  build: {
    id: 'build', name: '建筑池（待命）', short: '建', kind: 'build', source: null,
    finite: false, color: '#93a6bf', order: 9
  },
  idle: {
    id: 'idle', name: '闲置', short: '闲', kind: 'idle', source: null,
    finite: false, color: '#68736a', order: 10
  }
};

const POOL_ORDER = ['meat', 'berries', 'farm', 'wood', 'gold', 'stone', 'build', 'idle'];
const FINITE_POOLS = ['meat', 'berries'];
const EXIT_RULES = {
  meat: [],
  berries: []
};
const IDLE_FOOD_POOLS = ['meat', 'berries'];

function normalizePoolId(id) {
  if (id === 'sheep' || id === 'deer' || id === 'boar' || id === 'hunt') return 'meat';
  return id;
}
const TECH_DEFAULTS = Object.fromEntries(Object.keys(TECHS).map(id => [id, false]));
const BUILD_PREFIX = 'build:';
const AGE_NAMES = { dark: '黑暗', feudal: '封建', castle: '城堡', imperial: '帝王' };
/* 真实建造成本/时间，来源：Tooltips Mod + towncenter.vercel.app/buildings。
 * 建造时间按 1 个村民计；多人施工按 3t/(n+2) 计算。
 * enabled/visible 为 false 的条目只进入建筑库，不会自动出现在计划卡。 */
const DEFAULT_BUILDS = [
  { id: 'lumber1', name: '伐木场', cost: { wood: 100 }, time: 35, age: 'dark', enabled: false, visible: false, start: 0, trigger: 'time', from: 'wood', count: 1, returnTarget: 'auto', kind: 'economic', relatedPool: 'wood', requires: [], category: 'economic', unique: false, civs: [], water: false, upgrade: false, special: false, unsupported: false, hint: '' },
  { id: 'mill1', name: '磨坊', cost: { wood: 100 }, time: 35, age: 'dark', enabled: false, visible: false, start: 0, trigger: 'time', from: 'farm', count: 1, returnTarget: 'auto', kind: 'economic', relatedPool: 'farm', requires: [], category: 'economic', unique: false, civs: [], water: false, upgrade: false, special: false, unsupported: false, hint: '' },
  { id: 'market1', name: '市场', cost: { wood: 175 }, time: 60, age: 'feudal', enabled: false, visible: true, start: 0, trigger: 'time', from: 'wood', count: 1, returnTarget: 'auto', kind: 'economic', relatedPool: 'gold', requires: ['mill1'], category: 'economic', unique: false, civs: [], water: false, upgrade: false, special: false, unsupported: false, hint: '' },
  { id: 'blacksmith1', name: '铁匠铺', cost: { wood: 150 }, time: 40, age: 'feudal', enabled: false, visible: true, start: 0, trigger: 'time', from: 'wood', count: 1, returnTarget: 'source', kind: 'military', relatedPool: null, requires: [], category: 'science', unique: false, civs: [], water: false, upgrade: false, special: false, unsupported: false, hint: '' },
  { id: 'castle1', name: '城堡', cost: { stone: 650 }, time: 200, age: 'castle', enabled: false, visible: false, start: 0, trigger: 'time', from: 'stone', count: 1, returnTarget: 'source', kind: 'military', relatedPool: null, requires: [], category: 'military', unique: false, civs: [], water: false, upgrade: false, special: false, unsupported: false, hint: '' }
];

function catalogBuild(id, name, cost, time, age, extra = {}) {
  return {
    enabled: false, visible: false, start: 0, trigger: 'time', from: 'wood',
    count: 0, returnTarget: 'source', kind: 'economic', relatedPool: null,
    requires: [], category: 'economic', unique: false, civs: [], water: false,
    upgrade: false, special: false, unsupported: false, hint: '',
    ...extra, id, name, cost, time, age
  };
}

/* 全建筑库：通用建筑可选；文明专属保留但标注；升级/特殊项只展示说明，不进入普通计划。 */
const BUILD_LIBRARY = [
  catalogBuild('house', '房屋', { wood: 25 }, 25, 'dark', { kind: 'economic', from: 'wood', category: 'economic' }),
  catalogBuild('mining', '采矿场', { wood: 100 }, 35, 'dark', { kind: 'economic', from: 'wood', category: 'economic' }),
  catalogBuild('barracks', '兵营', { wood: 175 }, 50, 'dark', { kind: 'military', category: 'military' }),
  catalogBuild('dock', '码头', { wood: 150 }, 35, 'dark', { kind: 'military', category: 'water', water: true, hint: '水上建筑；只计算成本/建造时间' }),
  catalogBuild('outpost', '哨塔', { wood: 25, stone: 5 }, 15, 'dark', { kind: 'military', category: 'defense' }),
  catalogBuild('palisade', '木栅栏', { wood: 3 }, 7, 'dark', { kind: 'military', category: 'defense' }),
  catalogBuild('palisadeGate', '木栅门', { wood: 30 }, 30, 'dark', { kind: 'military', category: 'defense' }),
  catalogBuild('archery', '靶场', { wood: 175 }, 50, 'feudal', { kind: 'military', category: 'military', requires: ['barracks'] }),
  catalogBuild('stable', '马厩', { wood: 175 }, 50, 'feudal', { kind: 'military', category: 'military', requires: ['barracks'] }),
  catalogBuild('siege', '攻城武器厂', { wood: 200 }, 40, 'castle', { kind: 'military', category: 'military' }),
  catalogBuild('monastery', '修道院', { wood: 175 }, 40, 'castle', { kind: 'military', category: 'science' }),
  catalogBuild('university', '大学', { wood: 200 }, 60, 'castle', { kind: 'military', category: 'science' }),
  catalogBuild('watchtower', '箭塔', { wood: 35, stone: 125 }, 80, 'feudal', { kind: 'military', category: 'defense' }),
  catalogBuild('stonewall', '石墙', { stone: 5 }, 10, 'feudal', { kind: 'military', category: 'defense' }),
  catalogBuild('gate', '石门', { stone: 30 }, 70, 'feudal', { kind: 'military', category: 'defense' }),
  catalogBuild('bombard', '炮塔', { gold: 100, stone: 125 }, 80, 'imperial', { kind: 'military', category: 'defense' }),
  catalogBuild('wonder', '奇观', { wood: 1000, gold: 1000, stone: 1000 }, 3500, 'imperial', { kind: 'military', category: 'special' }),
  catalogBuild('towncenter', '城镇中心', { wood: 275, stone: 100 }, 150, 'dark', { kind: 'economic', category: 'special', special: true, hint: '多 TC 未接入，暂不进入普通计划' }),
  catalogBuild('farm', '农田', { wood: 60 }, 15, 'dark', { kind: 'economic', category: 'special', special: true, hint: '由农田卡管理（当前 60W/8s）' }),
  catalogBuild('fishTrap', '渔网', { wood: 100 }, 40, 'feudal', { kind: 'economic', category: 'water', water: true, special: true, hint: '需渔船建造，暂未接入' }),
  catalogBuild('guardTower', '防卫塔', { wood: 35, stone: 125 }, 80, 'castle', { kind: 'military', category: 'special', upgrade: true, hint: '由箭塔升级，需科技系统' }),
  catalogBuild('keep', '要塞', { wood: 35, stone: 125 }, 80, 'imperial', { kind: 'military', category: 'special', upgrade: true, hint: '由防卫塔升级，需科技系统' }),
  catalogBuild('fortifiedWall', '加固城墙', { stone: 5 }, 10, 'castle', { kind: 'military', category: 'special', upgrade: true, hint: '由石墙升级，需科技系统' }),
  catalogBuild('caravanserai', '商队旅馆', { wood: 175, stone: 50 }, 60, 'imperial', { kind: 'economic', category: 'economic', unique: true, civs: ['印度斯坦', '波斯'] }),
  catalogBuild('donjon', '多恩塔', { wood: 50, stone: 175 }, 125, 'dark', { kind: 'military', category: 'defense', unique: true, civs: ['西西里'] }),
  catalogBuild('feitoria', '商站', { gold: 350, stone: 300 }, 120, 'imperial', { kind: 'economic', category: 'economic', unique: true, civs: ['葡萄牙'] }),
  catalogBuild('folwark', '农庄', { wood: 100 }, 40, 'dark', { kind: 'economic', category: 'economic', unique: true, civs: ['波兰'] }),
  catalogBuild('fortifiedChurch', '加固教堂', { wood: 200 }, 40, 'castle', { kind: 'military', category: 'science', unique: true, civs: ['亚美尼亚', '格鲁吉亚'] }),
  catalogBuild('harbor', '港口', { wood: 150 }, 35, 'castle', { kind: 'military', category: 'water', unique: true, water: true, civs: ['马来'] }),
  catalogBuild('krepost', '堡垒', { stone: 350 }, 150, 'castle', { kind: 'military', category: 'defense', unique: true, civs: ['保加利亚'] }),
  catalogBuild('muleCart', '骡车', { food: 20, wood: 80 }, 25, 'dark', { kind: 'economic', category: 'economic', unique: true, civs: ['亚美尼亚', '格鲁吉亚'] }),
  catalogBuild('pasture', '牧场', { wood: 110 }, 22, 'dark', { kind: 'economic', category: 'economic', unique: true, civs: ['契丹'] }),
  catalogBuild('settlement', '定居点', { wood: 125 }, 40, 'dark', { kind: 'economic', category: 'economic', unique: true, civs: [] })
];
BUILD_LIBRARY.forEach(def => {
  if (!DEFAULT_BUILDS.some(b => b.id === def.id)) DEFAULT_BUILDS.push(def);
});
const DEFAULT_AGES = { feudal: null, castle: null, imperial: null };

function isBuildPool(id) {
  return typeof id === 'string' && id.indexOf(BUILD_PREFIX) === 0;
}
function buildIdOf(pool) {
  return isBuildPool(pool) ? pool.slice(BUILD_PREFIX.length) : null;
}
function buildPoolOf(id) {
  return BUILD_PREFIX + id;
}
function buildDef(input, pool) {
  const id = buildIdOf(pool);
  if (!id) return null;
  return (input.builds || []).find(b => b.id === id && b.enabled) || null;
}
function poolDef(input, id) {
  if (isBuildPool(id)) {
    const b = buildDef(input, id);
    return b
      ? { id, name: b.name, short: b.name.slice(0, 1), kind: 'build', source: null, finite: false, color: '#8d9cb0' }
      : null;
  }
  return POOL_DEFS[id] || null;
}
/* AoE2: n 个村民同时施工时，建造时间 = 3t/(n+2)，即速度 = (n+2)/3。 */
function buildSpeed(n) {
  if (!(n > 0)) return 0;
  return (n + 2) / 3;
}

function buildGate(input, def) {
  if (def && def.trigger === 'age') {
    if (def.age === 'dark') return 0;
    const t = input.ages && input.ages[def.age];
    return t == null ? null : Number(t);
  }
  return Number(def && def.start) || 0;
}

function ageCompleteAt(ctx, age) {
  if (!age || age === 'dark') return 0;
  if (ctx.input.ageMode === 'actual') {
    const ev = (ctx.events || []).find(e => e.kind === 'age_complete' && e.age === age);
    if (ev) return Number(ev.t);
    if ((AGE_RANK[ctx.age] || 1) >= (AGE_RANK[age] || 1)) return 0;
    return null;
  }
  const target = ctx.input.ages && ctx.input.ages[age];
  return target == null ? null : Number(target);
}

function ageStartTriggerAt(ctx, age) {
  const ev = (ctx.events || []).find(e => e.kind === 'age_start' && e.age === age);
  return ev ? Number(ev.start) : null;
}

function planTriggerAt(ctx, plan) {
  const trigger = plan && plan.trigger;
  if (trigger === 'auto') return 0;
  if (trigger === 'age') return ageCompleteAt(ctx, plan.triggerAge || plan.age);
  if (trigger === 'ageup') return ageStartTriggerAt(ctx, plan.triggerAge || plan.age);
  return Number(plan && plan.start) || 0;
}

function triggerLabel(plan) {
  if (plan.trigger === 'auto') return '条件满足';
  if (plan.trigger === 'age') return `到达${AGE_NAMES[plan.triggerAge || plan.age] || '指定'}时代`;
  if (plan.trigger === 'ageup') return `点下升级${AGE_NAMES[plan.triggerAge || plan.age] || '指定'}时代`;
  return `指定时刻 ${Math.round(Number(plan.start) || 0)} 秒`;
}

function ageReached(input, age, t) {
  if (!age || age === 'dark') return true;
  const at = input.ages && input.ages[age];
  return at != null && t >= Number(at);
}

/* actual 模式读真实到达的时代；assume 保留旧行为（只按目标时刻解锁）。 */
function ageReachedCtx(ctx, age, t) {
  if (!age || age === 'dark') return true;
  if (ctx.input.ageMode === 'actual') {
    return (AGE_RANK[ctx.age] || 1) >= (AGE_RANK[age] || 1);
  }
  return ageReached(ctx.input, age, t);
}

/* 把计划/自动建筑 id 归一到可数的建筑类型。 */
function buildTypeOf(def) {
  const id = def && def.id;
  // 自动建筑用 *Auto id；必须先归一到与手动建筑相同的类型，
  // 否则“自动伐木场 + 自动磨坊”不会被时代前置计数。
  if (id === 'lumberAuto') return 'lumber';
  if (id === 'millAuto') return 'mill';
  if (id === 'goldMineAuto' || id === 'stoneMineAuto') return 'mining';
  if (id === 'houseAuto') return 'house';
  const base = String(id || '').replace(/\d+$/, '');
  if (['lumber', 'mill', 'mining', 'castle', 'house', 'market', 'blacksmith',
    'barracks', 'dock', 'archery', 'stable', 'university', 'siege', 'monastery'].includes(base)) {
    return base;
  }
  return id;
}

/* 数“已经完成”的建筑 site，而不是 completedBuilds（后者同 id 会覆盖）。 */
function agePrereqStatus(ctx, age, t) {
  const req = AGE_PREREQ[age];
  if (!req) return { age, met: true, count: 0, need: 0, label: '', missing: 0 };
  let count = 0;
  let castleDone = false;
  Object.values(ctx.builds || {}).forEach(b => {
    const type = buildTypeOf(b.def);
    if (!req.types.includes(type)) return;
    (b.sites || []).forEach(site => {
      if (!site.done) return;
      if (site.doneAt != null && site.doneAt > t) return;
      count += 1;
      if (type === 'castle') castleDone = true;
    });
  });
  const met = req.orCastle ? (castleDone || count >= req.need) : count >= req.need;
  return {
    age,
    met,
    count,
    need: req.need,
    label: req.label,
    missing: met ? 0 : Math.max(0, req.need - count)
  };
}

/* 经济科技：单独建表，不并入 TECHS（TECHS 是快照的 9 项全局开关）。 */
const RESEARCH_TECHS = {
  dba: { name: TECHS.dba.name, cost: { ...TECHS.dba.cost }, time: 25, age: 'feudal', building: 'lumber', level: 1, requires: [], tech: 'dba', effect: '木材采集 +20%' },
  bow: { name: TECHS.bow.name, cost: { ...TECHS.bow.cost }, time: 50, age: 'castle', building: 'lumber', level: 2, requires: ['dba'], tech: 'bow', effect: '木材采集 +20%（与双刃斧叠乘）' },
  tms: { name: TECHS.tms.name, cost: { ...TECHS.tms.cost }, time: 100, age: 'imperial', building: 'lumber', level: 3, requires: ['bow'], tech: 'tms', effect: '木材采集 +20%（与弓锯叠乘）' },
  collar: { name: '马轭', cost: { f: 75, w: 75 }, time: 20, age: 'feudal', building: 'mill', level: 1, requires: [], farmTech: 'collar', effect: '新农田容量 175 → 250' },
  plow: { name: '重犁', cost: { f: 125, w: 125 }, time: 40, age: 'castle', building: 'mill', level: 2, requires: ['collar'], farmTech: 'plow', effect: '新农田容量 250 → 375' },
  rotation: { name: '轮作', cost: { f: 250, w: 250 }, time: 70, age: 'imperial', building: 'mill', level: 3, requires: ['plow'], farmTech: 'rotation', effect: '新农田容量 375 → 550' },
  gm: { name: TECHS.gm.name, cost: { ...TECHS.gm.cost }, time: 30, age: 'feudal', building: 'mining', level: 1, requires: [], tech: 'gm', effect: '黄金采集 +15%' },
  gsm: { name: TECHS.gsm.name, cost: { ...TECHS.gsm.cost }, time: 75, age: 'castle', building: 'mining', level: 2, requires: ['gm'], tech: 'gsm', effect: '黄金采集 +15%（与金矿开采叠乘）' },
  sm: { name: TECHS.sm.name, cost: { ...TECHS.sm.cost }, time: 30, age: 'feudal', building: 'mining', level: 1, requires: [], tech: 'sm', effect: '石头采集 +15%' },
  ssm: { name: TECHS.ssm.name, cost: { ...TECHS.ssm.cost }, time: 75, age: 'castle', building: 'mining', level: 2, requires: ['sm'], tech: 'ssm', effect: '石头采集 +15%（与石矿开采叠乘）' },
  forging: { name: '锻造', cost: {f:150}, time: 50, age: 'feudal', building: 'blacksmith', level: 1, requires: [], effect: '' },
  ironCasting: { name: '铸铁', cost: {f:220,g:120}, time: 75, age: 'castle', building: 'blacksmith', level: 2, requires: ['forging'], effect: '' },
  blastFurnace: { name: '鼓风炉', cost: {f:275,g:225}, time: 100, age: 'imperial', building: 'blacksmith', level: 3, requires: ['ironCasting'], effect: '' },
  scaleMail: { name: '步兵鳞甲', cost: {f:100}, time: 40, age: 'feudal', building: 'blacksmith', level: 1, requires: [], effect: '' },
  chainMail: { name: '步兵锁甲', cost: {f:200,g:100}, time: 55, age: 'castle', building: 'blacksmith', level: 2, requires: ['scaleMail'], effect: '' },
  plateMail: { name: '步兵钢甲', cost: {f:300,g:200}, time: 75, age: 'imperial', building: 'blacksmith', level: 3, requires: ['chainMail'], effect: '' },
  scaleBarding: { name: '骑兵鳞甲', cost: {f:150}, time: 45, age: 'feudal', building: 'blacksmith', level: 1, requires: [], effect: '' },
  chainBarding: { name: '骑兵锁甲', cost: {f:250,g:150}, time: 60, age: 'castle', building: 'blacksmith', level: 2, requires: ['scaleBarding'], effect: '' },
  plateBarding: { name: '骑兵钢甲', cost: {f:350,g:200}, time: 75, age: 'imperial', building: 'blacksmith', level: 3, requires: ['chainBarding'], effect: '' },
  fletching: { name: '箭羽', cost: {f:100,g:50}, time: 30, age: 'feudal', building: 'blacksmith', level: 1, requires: [], effect: '' },
  bodkin: { name: '锥子箭', cost: {f:200,g:100}, time: 35, age: 'castle', building: 'blacksmith', level: 2, requires: ['fletching'], effect: '' },
  bracer: { name: '护腕', cost: {f:300,g:200}, time: 40, age: 'imperial', building: 'blacksmith', level: 3, requires: ['bodkin'], effect: '' },
  paddedArcher: { name: '弓兵皮甲', cost: {f:100}, time: 40, age: 'feudal', building: 'blacksmith', level: 1, requires: [], effect: '' },
  leatherArcher: { name: '弓兵鳞甲', cost: {f:150,g:100}, time: 55, age: 'castle', building: 'blacksmith', level: 2, requires: ['paddedArcher'], effect: '' },
  ringArcher: { name: '弓兵环甲', cost: {f:250,g:150}, time: 70, age: 'imperial', building: 'blacksmith', level: 3, requires: ['leatherArcher'], effect: '' },
  masonry: { name: '石匠', cost: {f:150,w:175}, time: 50, age: 'castle', building: 'university', level: 1, requires: [], effect: '' },
  architecture: { name: '建筑学', cost: {f:300,w:200}, time: 70, age: 'imperial', building: 'university', level: 2, requires: ['masonry'], effect: '' },
  ballistics: { name: '弹道学', cost: {f:300,w:175}, time: 60, age: 'castle', building: 'university', level: 1, requires: [], effect: '' },
  chemistry: { name: '化学', cost: {f:300,g:200}, time: 100, age: 'imperial', building: 'university', level: 2, requires: [], effect: '' },
  guardTower: { name: '警戒箭塔', cost: {f:100,w:250}, time: 30, age: 'castle', building: 'university', level: 1, requires: [], effect: '' },
  keep: { name: '大型箭塔', cost: {f:500,w:350}, time: 75, age: 'imperial', building: 'university', level: 2, requires: ['guardTower'], effect: '' },
  heatedShot: { name: '预热射击', cost: {f:200,g:150}, time: 40, age: 'castle', building: 'university', level: 1, requires: [], effect: '' },
  murderHoles: { name: '近射孔', cost: {f:200,s:100}, time: 35, age: 'castle', building: 'university', level: 1, requires: [], effect: '' },
  treadmillCrane: { name: '脚踏起重机', cost: {f:300,w:200}, time: 50, age: 'castle', building: 'university', level: 1, requires: [], effect: '' },
  fortifiedWall: { name: '垛墙', cost: {f:200,s:100}, time: 50, age: 'castle', building: 'university', level: 1, requires: [], effect: '' },
  arrowslits: { name: '射箭槽', cost: {f:250,w:250}, time: 25, age: 'castle', building: 'university', level: 1, requires: [], effect: '' },
  siegeEngineers: { name: '攻城技师', cost: {f:500,w:600}, time: 45, age: 'imperial', building: 'university', level: 2, requires: [], effect: '' },
  bombardTower: { name: '炮塔', cost: {f:800,w:400}, time: 60, age: 'imperial', building: 'university', level: 2, requires: ['chemistry'], effect: '' },
  conscription: { name: '征兵', cost: {f:150,g:150}, time: 60, age: 'imperial', building: 'castle', level: 1, requires: [], effect: '军事单位训练时间 -33%（僧侣除外）' },
  sappers: { name: '工兵', cost: {f:400,g:200}, time: 10, age: 'imperial', building: 'castle', level: 1, requires: [], effect: '' },
  hoardings: { name: '囤积', cost: {f:400,w:200}, time: 75, age: 'imperial', building: 'castle', level: 1, requires: [], effect: '' },
  arson: { name: '纵火', cost: {f:150,g:50}, time: 25, age: 'castle', building: 'barracks', level: 1, requires: [], effect: '' },
  squires: { name: '护卫', cost: {f:100}, time: 40, age: 'castle', building: 'barracks', level: 1, requires: [], effect: '' },
  gambesons: { name: '软甲', cost: {f:100,g:100}, time: 35, age: 'imperial', building: 'barracks', level: 2, requires: [], effect: '' },
  thumbRing: { name: '扳指', cost: {f:300,w:250}, time: 45, age: 'castle', building: 'archery', level: 1, requires: [], effect: '' },
  parthian: { name: '帕提亚战术', cost: {f:200,g:250}, time: 65, age: 'imperial', building: 'archery', level: 2, requires: ['thumbRing'], effect: '' },
  bloodlines: { name: '血统', cost: {f:150,g:100}, time: 50, age: 'feudal', building: 'stable', level: 1, requires: [], effect: '' },
  husbandry: { name: '畜牧', cost: {f:150}, time: 40, age: 'castle', building: 'stable', level: 2, requires: [], effect: '' },
  coinage: { name: '铸币术', cost: {f:200,g:100}, time: 70, age: 'castle', building: 'market', level: 1, requires: [], effect: '' },
  banking: { name: '银行业', cost: {f:300,g:200}, time: 70, age: 'imperial', building: 'market', level: 2, requires: ['coinage'], effect: '' },
  guilds: { name: '行会', cost: {f:300,g:200}, time: 50, age: 'imperial', building: 'market', level: 2, requires: [], effect: '' },
  redemption: { name: '救赎', cost: {g:400}, time: 60, age: 'castle', building: 'monastery', level: 1, requires: [], effect: '' },
  atonement: { name: '赎罪', cost: {g:400}, time: 40, age: 'castle', building: 'monastery', level: 1, requires: [], effect: '' },
  herbalMedicine: { name: '草药', cost: {g:350}, time: 40, age: 'castle', building: 'monastery', level: 1, requires: [], effect: '' },
  heresy: { name: '异端', cost: {g:1000}, time: 60, age: 'castle', building: 'monastery', level: 1, requires: [], effect: '' },
  sanctity: { name: '神圣', cost: {g:120}, time: 60, age: 'castle', building: 'monastery', level: 1, requires: [], effect: '' },
  fervor: { name: '狂热', cost: {g:140}, time: 50, age: 'castle', building: 'monastery', level: 1, requires: [], effect: '' },
  faith: { name: '信念', cost: {f:750,g:1000}, time: 60, age: 'imperial', building: 'monastery', level: 2, requires: [], effect: '' },
  illumination: { name: '启发', cost: {f:120,g:300}, time: 65, age: 'imperial', building: 'monastery', level: 2, requires: [], effect: '' },
  blockPrinting: { name: '雕版印刷术', cost: {f:200,g:300}, time: 50, age: 'imperial', building: 'monastery', level: 2, requires: [], effect: '' },
  theocracy: { name: '神权', cost: {f:200,g:300}, time: 75, age: 'imperial', building: 'monastery', level: 2, requires: [], effect: '' },
  gillnets: { name: '刺网', cost: {f:150,w:100}, time: 45, age: 'feudal', building: 'dock', level: 1, requires: [], effect: '' },
  careening: { name: '倾侧', cost: {f:250,g:150}, time: 60, age: 'castle', building: 'dock', level: 1, requires: [], effect: '' },
  dryDock: { name: '干船坞', cost: {f:400,w:250}, time: 60, age: 'castle', building: 'dock', level: 2, requires: ['careening'], effect: '' },
  shipwright: { name: '造船匠', cost: {f:400,w:200}, time: 60, age: 'imperial', building: 'dock', level: 3, requires: ['dryDock'], effect: '' },
};
const RESEARCH_ORDER = ['dba', 'bow', 'tms', 'collar', 'plow', 'rotation', 'gm', 'gsm', 'sm', 'ssm', 'forging', 'ironCasting', 'blastFurnace', 'scaleMail', 'chainMail', 'plateMail', 'scaleBarding', 'chainBarding', 'plateBarding', 'fletching', 'bodkin', 'bracer', 'paddedArcher', 'leatherArcher', 'ringArcher', 'masonry', 'architecture', 'ballistics', 'chemistry', 'guardTower', 'keep', 'heatedShot', 'murderHoles', 'treadmillCrane', 'fortifiedWall', 'arrowslits', 'siegeEngineers', 'bombardTower', 'conscription', 'sappers', 'hoardings', 'arson', 'squires', 'gambesons', 'thumbRing', 'parthian', 'bloodlines', 'husbandry', 'coinage', 'banking', 'guilds', 'redemption', 'atonement', 'herbalMedicine', 'heresy', 'sanctity', 'fervor', 'faith', 'illumination', 'blockPrinting', 'theocracy', 'gillnets', 'careening', 'dryDock', 'shipwright'];
const RESEARCH_GROUPS = {
  lumber: ['dba', 'bow', 'tms'],
  mill: ['collar', 'plow', 'rotation'],
  mining: ['gm', 'gsm', 'sm', 'ssm'],
  blacksmith: ['forging', 'ironCasting', 'blastFurnace', 'scaleMail', 'chainMail', 'plateMail', 'scaleBarding', 'chainBarding', 'plateBarding', 'fletching', 'bodkin', 'bracer', 'paddedArcher', 'leatherArcher', 'ringArcher'],
  university: ['masonry', 'architecture', 'ballistics', 'chemistry', 'guardTower', 'keep', 'heatedShot', 'murderHoles', 'treadmillCrane', 'fortifiedWall', 'arrowslits', 'siegeEngineers', 'bombardTower'],
  castle: ['conscription', 'sappers', 'hoardings'],
  barracks: ['arson', 'squires', 'gambesons'],
  archery: ['thumbRing', 'parthian'],
  stable: ['bloodlines', 'husbandry'],
  siege: [],
  market: ['coinage', 'banking', 'guilds'],
  monastery: ['redemption', 'atonement', 'herbalMedicine', 'heresy', 'sanctity', 'fervor', 'faith', 'illumination', 'blockPrinting', 'theocracy'],
  dock: ['gillnets', 'careening', 'dryDock', 'shipwright'],
};
const TECH_BUILDING_NAMES = { lumber: '伐木场', mill: '磨坊', mining: '采矿场', blacksmith: '铁匠铺', university: '大学', castle: '城堡', barracks: '兵营', archery: '靶场', stable: '马厩', market: '市场', monastery: '修道院', siege: '攻城武器厂', dock: '码头' };
const TECH_COST_KEYS = { f: 'food', w: 'wood', g: 'gold', s: 'stone' };

/* 单位升级科技：与普通研究共用建筑 site 队列；完成后解锁对应 MILITARY_UNITS 阶段。 */
const UNIT_UPGRADE_TECHS = {
  maa: { name: '步兵', cost: { f: 100, g: 40 }, time: 40, age: 'feudal', building: 'barracks', level: 1, requires: [], effect: '解锁步兵' },
  longSwordsman: { name: '长剑士', cost: { f: 200, g: 65 }, time: 45, age: 'castle', building: 'barracks', level: 2, requires: ['maa'], effect: '解锁长剑士' },
  twoHandedSwordsman: { name: '双手剑士', cost: { f: 300, g: 100 }, time: 75, age: 'imperial', building: 'barracks', level: 3, requires: ['longSwordsman'], effect: '解锁双手剑士' },
  champion: { name: '冠军剑士', cost: { f: 750, g: 350 }, time: 100, age: 'imperial', building: 'barracks', level: 4, requires: ['twoHandedSwordsman'], effect: '解锁冠军剑士' },
  pikeman: { name: '长戟兵', cost: { f: 215, g: 90 }, time: 45, age: 'castle', building: 'barracks', level: 2, requires: [], effect: '解锁长戟兵' },
  halberdier: { name: '长枪兵', cost: { f: 300, g: 600 }, time: 75, age: 'imperial', building: 'barracks', level: 3, requires: ['pikeman'], effect: '解锁长枪兵' },
  crossbowman: { name: '弩手', cost: { f: 125, g: 75 }, time: 35, age: 'castle', building: 'archery', level: 1, requires: [], effect: '解锁弩手' },
  arbalester: { name: '劲弩手', cost: { f: 350, g: 300 }, time: 50, age: 'imperial', building: 'archery', level: 2, requires: ['crossbowman'], effect: '解锁劲弩手' },
  eliteSkirmisher: { name: '精锐掷矛手', cost: { f: 230, g: 130 }, time: 50, age: 'castle', building: 'archery', level: 1, requires: [], effect: '解锁精锐掷矛手' },
  heavyCavArcher: { name: '重装骑射手', cost: { f: 500, g: 400 }, time: 50, age: 'imperial', building: 'archery', level: 2, requires: [], effect: '解锁重装骑射手' },
  lightCavalry: { name: '轻骑兵', cost: { f: 150, g: 100 }, time: 45, age: 'castle', building: 'stable', level: 1, requires: [], effect: '解锁轻骑兵' },
  hussar: { name: '翼骑兵', cost: { f: 500, g: 600 }, time: 50, age: 'imperial', building: 'stable', level: 2, requires: ['lightCavalry'], effect: '解锁翼骑兵' },
  cavalier: { name: '重装骑士', cost: { f: 300, g: 300 }, time: 100, age: 'imperial', building: 'stable', level: 1, requires: [], effect: '解锁重装骑士' },
  paladin: { name: '圣骑士', cost: { f: 1300, g: 750 }, time: 170, age: 'imperial', building: 'stable', level: 2, requires: ['cavalier'], effect: '解锁圣骑士' },
  onager: { name: '中型投石车', cost: { w: 800, g: 500 }, time: 75, age: 'imperial', building: 'siege', level: 1, requires: [], effect: '解锁中型投石车' },
  heavyScorpion: { name: '重型弩炮', cost: { w: 1000, g: 500 }, time: 75, age: 'imperial', building: 'siege', level: 1, requires: [], effect: '解锁重型弩炮' },
  cappedRam: { name: '重型冲车', cost: { w: 300 }, time: 50, age: 'imperial', building: 'siege', level: 1, requires: [], effect: '解锁重型冲车' },
  siegeRam: { name: '攻城冲车', cost: { w: 1000 }, time: 75, age: 'imperial', building: 'siege', level: 2, requires: ['cappedRam'], effect: '解锁攻城冲车' }
};
Object.assign(RESEARCH_TECHS, UNIT_UPGRADE_TECHS);
const AUTO_QUEUE_TECHS = new Set();
Object.entries(UNIT_UPGRADE_TECHS).forEach(([id, def]) => {
  def.autoQueue = true;
  AUTO_QUEUE_TECHS.add(id);
  RESEARCH_ORDER.push(id);
  (RESEARCH_GROUPS[def.building] || (RESEARCH_GROUPS[def.building] = [])).push(id);
});

function isAutoQueueTech(id) {
  return AUTO_QUEUE_TECHS.has(id);
}

/* 军事生产建筑：数据保留，但暂不进入科技计划，等统一建筑队列/军事生产落地。 */
const DEFERRED_RESEARCH_BUILDINGS = new Set();
Object.values(RESEARCH_TECHS).forEach(def => {
  if (DEFERRED_RESEARCH_BUILDINGS.has(def.building)) def.deferred = 'productionQueue';
});
const RESEARCH_ACTIVE_GROUPS = Object.keys(RESEARCH_GROUPS).filter(type => !DEFERRED_RESEARCH_BUILDINGS.has(type));

function isTechActive(id) {
  const def = RESEARCH_TECHS[id];
  return !!def && !def.deferred;
}

/* TC 科技：占用城镇中心，不占建筑。时间是标准研究时间（无文明加成）。 */
const TC_TECHS = {
  loom: {
    name: '织布机', cost: { f: 50 }, time: 25, age: 'dark', requires: [],
    effect: '村民生命/护甲；本模型不模拟战斗'
  },
  wheelbarrow: {
    name: '独轮手推车', cost: { f: 175, w: 50 }, time: 75, age: 'feudal', requires: [],
    tech: 'wb', effect: '移动 +10%、携带 +25%'
  },
  handCart: {
    name: '手推车', cost: { f: 300, w: 200 }, time: 55, age: 'castle', requires: ['wheelbarrow'],
    tech: 'hc', effect: '移动 +10%、携带 +50%'
  },
  townWatch: {
    name: '城镇瞭望', cost: { f: 75 }, time: 25, age: 'feudal', requires: [],
    effect: '建筑视野 +4；本模型不模拟视野'
  },
  townPatrol: {
    name: '城镇巡逻', cost: { f: 300, g: 100 }, time: 40, age: 'castle', requires: ['townWatch'],
    effect: '建筑视野 +4；本模型不模拟视野'
  }
};
const TC_TECH_ORDER = ['loom', 'wheelbarrow', 'handCart', 'townWatch', 'townPatrol'];

/* 陆战军事单位线（生产模型，不模拟战斗/移动/单位升级）。
 * 同一升级线合并为一条；成本/训练时间取该线通用值。 */
const MILITARY_UNITS = {
  militia: {
    id: 'militia', name: '民兵', building: 'barracks', age: 'dark',
    cost: { f: 60, g: 20 }, time: 21, pop: 1,
    effect: '民兵→冠军剑士；不模拟单位升级/战斗'
  },
  spear: {
    id: 'spear', name: '长矛兵', building: 'barracks', age: 'feudal',
    cost: { f: 35, w: 25 }, time: 22, pop: 1,
    effect: '长矛兵→长戟兵；不模拟单位升级/战斗'
  },
  archer: {
    id: 'archer', name: '步弓手', building: 'archery', age: 'feudal',
    cost: { w: 25, g: 45 }, time: 35, pop: 1,
    effect: '基础步弓手；不模拟战斗'
  },
  xbow: {
    id: 'xbow', name: '弩手', building: 'archery', age: 'castle',
    cost: { w: 25, g: 45 }, time: 27, pop: 1,
    effect: '弩手线；不模拟单位升级/战斗'
  },
  skirm: {
    id: 'skirm', name: '掷矛手', building: 'archery', age: 'feudal',
    cost: { f: 25, w: 35 }, time: 26, pop: 1,
    effect: '基础掷矛手；不模拟战斗'
  },
  eskirm: {
    id: 'eskirm', name: '精锐掷矛手', building: 'archery', age: 'castle',
    cost: { f: 25, w: 35 }, time: 22, pop: 1,
    requiresTech: 'eliteSkirmisher', effect: '掷矛手升级；不模拟战斗'
  },
  cavarcher: {
    id: 'cavarcher', name: '骑射手', building: 'archery', age: 'castle',
    cost: { w: 40, g: 60 }, time: 37, pop: 1,
    effect: '骑射手线；不模拟战斗'
  },
  hcavarcher: {
    id: 'hcavarcher', name: '重装骑射手', building: 'archery', age: 'imperial',
    cost: { w: 40, g: 60 }, time: 30, pop: 1,
    requiresTech: 'heavyCavArcher', effect: '骑射手升级；不模拟战斗'
  },
  handcannon: {
    id: 'handcannon', name: '火枪手', building: 'archery', age: 'imperial',
    cost: { f: 45, g: 65 }, time: 34, pop: 1,
    effect: '火枪手；不模拟战斗'
  },
  scout: {
    id: 'scout', name: '斥候骑兵', building: 'stable', age: 'feudal',
    cost: { f: 80 }, time: 30, pop: 1,
    effect: '斥候→翼骑兵；不模拟单位升级/战斗'
  },
  knight: {
    id: 'knight', name: '骑士', building: 'stable', age: 'castle',
    cost: { f: 60, g: 75 }, time: 30, pop: 1,
    effect: '骑士→游侠；不模拟单位升级/战斗'
  },
  mangonel: {
    id: 'mangonel', name: '投石车', building: 'siege', age: 'castle',
    cost: { w: 160, g: 135 }, time: 46, pop: 1,
    effect: '轻型/中型/重型投石车；不模拟战斗'
  },
  scorpion: {
    id: 'scorpion', name: '弩炮', building: 'siege', age: 'castle',
    cost: { w: 75, g: 75 }, time: 30, pop: 1,
    effect: '弩炮线；不模拟战斗'
  },
  ram: {
    id: 'ram', name: '攻城锤', building: 'siege', age: 'castle',
    cost: { w: 160, g: 75 }, time: 36, pop: 1,
    effect: '攻城锤→重型冲车；不模拟战斗'
  },
  monk: {
    id: 'monk', name: '僧侣', building: 'monastery', age: 'castle',
    cost: { g: 100 }, time: 51, pop: 1,
    effect: '僧侣；不模拟治疗/招降/移动'
  },
  trebuchet: {
    id: 'trebuchet', name: '巨型投石机', building: 'castle', age: 'castle',
    cost: { w: 200, g: 200 }, time: 50, pop: 1,
    effect: '巨型投石机；不模拟战斗'
  },
  bombard: {
    id: 'bombard', name: '火炮', building: 'siege', age: 'imperial',
    cost: { w: 225, g: 225 }, time: 56, pop: 1,
    effect: '火炮；不模拟战斗'
  },
  maa: {
    id: 'maa', name: '步兵', building: 'barracks', age: 'feudal',
    cost: { f: 60, g: 20 }, time: 21, pop: 1, requiresTech: 'maa',
    effect: '民兵升级；不模拟战斗'
  },
  longSwordsman: {
    id: 'longSwordsman', name: '长剑士', building: 'barracks', age: 'castle',
    cost: { f: 60, g: 20 }, time: 21, pop: 1, requiresTech: 'longSwordsman',
    effect: '步兵升级；不模拟战斗'
  },
  twoHandedSwordsman: {
    id: 'twoHandedSwordsman', name: '双手剑士', building: 'barracks', age: 'imperial',
    cost: { f: 60, g: 20 }, time: 21, pop: 1, requiresTech: 'twoHandedSwordsman',
    effect: '长剑士升级；不模拟战斗'
  },
  champion: {
    id: 'champion', name: '冠军剑士', building: 'barracks', age: 'imperial',
    cost: { f: 60, g: 20 }, time: 21, pop: 1, requiresTech: 'champion',
    effect: '双手剑士升级；不模拟战斗'
  },
  pikeman: {
    id: 'pikeman', name: '长戟兵', building: 'barracks', age: 'castle',
    cost: { f: 35, w: 25 }, time: 22, pop: 1, requiresTech: 'pikeman',
    effect: '长矛兵升级；不模拟战斗'
  },
  halberdier: {
    id: 'halberdier', name: '长枪兵', building: 'barracks', age: 'imperial',
    cost: { f: 35, w: 25 }, time: 22, pop: 1, requiresTech: 'halberdier',
    effect: '长戟兵升级；不模拟战斗'
  },
  crossbowman: {
    id: 'crossbowman', name: '弩手', building: 'archery', age: 'castle',
    cost: { w: 25, g: 45 }, time: 27, pop: 1, requiresTech: 'crossbowman',
    effect: '步弓升级；不模拟战斗'
  },
  arbalester: {
    id: 'arbalester', name: '劲弩手', building: 'archery', age: 'imperial',
    cost: { w: 25, g: 45 }, time: 27, pop: 1, requiresTech: 'arbalester',
    effect: '弩手升级；不模拟战斗'
  },
  lightCavalry: {
    id: 'lightCavalry', name: '轻骑兵', building: 'stable', age: 'castle',
    cost: { f: 80 }, time: 30, pop: 1, requiresTech: 'lightCavalry',
    effect: '斥候升级；不模拟战斗'
  },
  hussar: {
    id: 'hussar', name: '翼骑兵', building: 'stable', age: 'imperial',
    cost: { f: 80 }, time: 30, pop: 1, requiresTech: 'hussar',
    effect: '轻骑兵升级；不模拟战斗'
  },
  cavalier: {
    id: 'cavalier', name: '重装骑士', building: 'stable', age: 'imperial',
    cost: { f: 60, g: 75 }, time: 30, pop: 1, requiresTech: 'cavalier',
    effect: '骑士升级；不模拟战斗'
  },
  paladin: {
    id: 'paladin', name: '圣骑士', building: 'stable', age: 'imperial',
    cost: { f: 60, g: 75 }, time: 30, pop: 1, requiresTech: 'paladin',
    effect: '重装骑士升级；不模拟战斗'
  },
  onager: {
    id: 'onager', name: '中型投石车', building: 'siege', age: 'imperial',
    cost: { w: 160, g: 135 }, time: 46, pop: 1, requiresTech: 'onager',
    effect: '投石车升级；不模拟战斗'
  },
  heavyScorpion: {
    id: 'heavyScorpion', name: '重型弩炮', building: 'siege', age: 'imperial',
    cost: { w: 75, g: 75 }, time: 30, pop: 1, requiresTech: 'heavyScorpion',
    effect: '弩炮升级；不模拟战斗'
  },
  cappedRam: {
    id: 'cappedRam', name: '重型冲车', building: 'siege', age: 'imperial',
    cost: { w: 160, g: 75 }, time: 36, pop: 1, requiresTech: 'cappedRam',
    effect: '攻城锤升级；不模拟战斗'
  },
  siegeRam: {
    id: 'siegeRam', name: '攻城冲车', building: 'siege', age: 'imperial',
    cost: { w: 160, g: 75 }, time: 36, pop: 1, requiresTech: 'siegeRam',
    effect: '重型冲车升级；不模拟战斗'
  }
};
const MILITARY_GROUPS = [
  { building: 'barracks', name: '兵营', units: ['militia', 'maa', 'longSwordsman', 'twoHandedSwordsman', 'champion', 'spear', 'pikeman', 'halberdier'] },
  { building: 'archery', name: '靶场', units: ['archer', 'crossbowman', 'arbalester', 'skirm', 'eskirm', 'cavarcher', 'hcavarcher', 'handcannon'] },
  { building: 'stable', name: '马厩', units: ['scout', 'lightCavalry', 'hussar', 'knight', 'cavalier', 'paladin'] },
  { building: 'siege', name: '攻城武器厂', units: ['mangonel', 'onager', 'scorpion', 'heavyScorpion', 'ram', 'cappedRam', 'siegeRam', 'bombard'] },
  { building: 'monastery', name: '修道院', units: ['monk'] },
  { building: 'castle', name: '城堡', units: ['trebuchet'] }
];
const MILITARY_ORDER = MILITARY_GROUPS.flatMap(g => g.units);

/* 兵种系：UI 只显示“系”，后置阶段以升级勾选项呈现。 */
const MILITARY_FAMILIES = [
  { id: 'militia', name: '民兵系', building: 'barracks', stages: [
    { unit: 'militia', name: '民兵', tech: null },
    { unit: 'maa', name: '剑士', tech: 'maa' },
    { unit: 'longSwordsman', name: '长剑士', tech: 'longSwordsman' },
    { unit: 'twoHandedSwordsman', name: '双手剑士', tech: 'twoHandedSwordsman' },
    { unit: 'champion', name: '冠军剑士', tech: 'champion' }
  ] },
  { id: 'spear', name: '长矛兵系', building: 'barracks', stages: [
    { unit: 'spear', name: '长矛兵', tech: null },
    { unit: 'pikeman', name: '长戟兵', tech: 'pikeman' },
    { unit: 'halberdier', name: '长枪兵', tech: 'halberdier' }
  ] },
  { id: 'archer', name: '步弓系', building: 'archery', stages: [
    { unit: 'archer', name: '步弓手', tech: null },
    { unit: 'crossbowman', name: '弩手', tech: 'crossbowman' },
    { unit: 'arbalester', name: '劲弩手', tech: 'arbalester' }
  ] },
  { id: 'skirm', name: '掷矛系', building: 'archery', stages: [
    { unit: 'skirm', name: '掷矛手', tech: null },
    { unit: 'eskirm', name: '精锐掷矛手', tech: 'eliteSkirmisher' }
  ] },
  { id: 'cavarcher', name: '骑射系', building: 'archery', stages: [
    { unit: 'cavarcher', name: '骑射手', tech: null },
    { unit: 'hcavarcher', name: '重装骑射手', tech: 'heavyCavArcher' }
  ] },
  { id: 'handcannon', name: '火枪手', building: 'archery', stages: [
    { unit: 'handcannon', name: '火枪手', tech: null }
  ] },
  { id: 'scout', name: '斥候系', building: 'stable', stages: [
    { unit: 'scout', name: '斥候骑兵', tech: null },
    { unit: 'lightCavalry', name: '轻骑兵', tech: 'lightCavalry' },
    { unit: 'hussar', name: '翼骑兵', tech: 'hussar' }
  ] },
  { id: 'knight', name: '骑士系', building: 'stable', stages: [
    { unit: 'knight', name: '骑士', tech: null },
    { unit: 'cavalier', name: '重装骑士', tech: 'cavalier' },
    { unit: 'paladin', name: '圣骑士', tech: 'paladin' }
  ] },
  { id: 'mangonel', name: '投石车系', building: 'siege', stages: [
    { unit: 'mangonel', name: '投石车', tech: null },
    { unit: 'onager', name: '中型投石车', tech: 'onager' }
  ] },
  { id: 'scorpion', name: '弩炮系', building: 'siege', stages: [
    { unit: 'scorpion', name: '弩炮', tech: null },
    { unit: 'heavyScorpion', name: '重型弩炮', tech: 'heavyScorpion' }
  ] },
  { id: 'ram', name: '攻城锤系', building: 'siege', stages: [
    { unit: 'ram', name: '攻城锤', tech: null },
    { unit: 'cappedRam', name: '重型冲车', tech: 'cappedRam' },
    { unit: 'siegeRam', name: '攻城冲车', tech: 'siegeRam' }
  ] },
  { id: 'bombard', name: '火炮', building: 'siege', stages: [
    { unit: 'bombard', name: '火炮', tech: null }
  ] },
  { id: 'monk', name: '僧侣', building: 'monastery', stages: [
    { unit: 'monk', name: '僧侣', tech: null }
  ] },
  { id: 'trebuchet', name: '巨型投石机', building: 'castle', stages: [
    { unit: 'trebuchet', name: '巨型投石机', tech: null }
  ] }
];

const DEFAULT_TIMELINE = {
  version: 1,
  horizonMinutes: 20,
  viewMinutes: 10,
  startVillagers: 3,
  startFood: 200,
  startWood: 200,
  startGold: 100,
  startStone: 200,
  houseCap: 5,
  ages: { feudal: null, castle: null, imperial: null },
  ageMode: 'assume',
  autoMilitaryUpgrades: true,
  modifiers: {
    unitTrainTime: { byUnit: {}, byBuilding: {} },
    buildingTime: { byBuilding: {} }
  },
  efficiency: 0.90,
  farmTech: 'none',
  techs: { ...TECH_DEFAULTS, ...Object.fromEntries(Object.keys(RESEARCH_TECHS).map(id => [id, false])) },
  techPlan: [],
  tcTechPlan: [],
  militaryPlan: [],
  pools: {
    sheep: { enabled: true, count: 8 },
    berries: { enabled: true, count: 6 },
    deer: { enabled: true, count: 3 },
    boar: { enabled: true, count: 2 }
  },
  autoTrain: true,
  autoHouse: true,
  autoHouseResource: false,
  farmReseed: true,
  startPool: 'meat',
  birthPool: 'meat',
  birthTargets: {},
  manualBirths: [],
  stopAtPop: 30,
  trainingHoldUntil: 0,
  stopTrainingAt: null,
  builds: DEFAULT_BUILDS.map(b => ({ ...b, cost: { ...b.cost } })),
  moves: []
};

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function clamp(n, min, max) {
  n = Number(n);
  if (!isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function normalizeTechs(techs) {
  const out = { ...TECH_DEFAULTS };
  Object.keys(RESEARCH_TECHS).forEach(id => { out[id] = false; });
  if (techs && typeof techs === 'object') {
    Object.keys(out).forEach(id => { out[id] = !!techs[id]; });
  }
  return out;
}

/* 单位训练/建筑建造时间的可调接口。
 * 数值为“耗时乘数”：<1 表示更快，例如 0.85 = 快 15%。
 * 文明加成写入 input.modifiers；科技效果（征兵）在 unitTrainSeconds 内叠加。 */
const UNIT_TRAIN_TIME_TECHS = { conscription: 2 / 3 };
const CONSCRIPTION_EXEMPT = new Set(['monk']);
const DEFAULT_MODIFIERS = {
  unitTrainTime: { byUnit: {}, byBuilding: {} },
  buildingTime: { byBuilding: {} }
};

function normalizeModifierMap(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  Object.keys(raw).forEach(key => {
    const n = Number(raw[key]);
    if (Number.isFinite(n) && n > 0) out[String(key)] = n;
  });
  return out;
}

function normalizeModifiers(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const unit = src.unitTrainTime && typeof src.unitTrainTime === 'object' ? src.unitTrainTime : {};
  const building = src.buildingTime && typeof src.buildingTime === 'object' ? src.buildingTime : {};
  return {
    unitTrainTime: {
      byUnit: normalizeModifierMap(unit.byUnit),
      byBuilding: normalizeModifierMap(unit.byBuilding)
    },
    buildingTime: {
      byBuilding: normalizeModifierMap(building.byBuilding)
    }
  };
}

function unitTrainSeconds(def, input, techs) {
  if (!def) return 0;
  const mods = (input && input.modifiers) || DEFAULT_MODIFIERS;
  const unitMods = mods.unitTrainTime || {};
  const byUnit = unitMods.byUnit || {};
  const byBuilding = unitMods.byBuilding || {};
  let mult = (byUnit[def.id] != null ? byUnit[def.id] : 1)
    * (byBuilding[def.building] != null ? byBuilding[def.building] : 1);
  Object.keys(UNIT_TRAIN_TIME_TECHS).forEach(id => {
    if (techs && techs[id] && !(id === 'conscription' && CONSCRIPTION_EXEMPT.has(def.id))) mult *= UNIT_TRAIN_TIME_TECHS[id];
  });
  return Math.max(1, Math.round((Number(def.time) || 0) * mult));
}

function buildingSeconds(def, input) {
  if (!def) return 0;
  const mods = (input && input.modifiers) || DEFAULT_MODIFIERS;
  const byBuilding = (mods.buildingTime && mods.buildingTime.byBuilding) || {};
  const mult = byBuilding[def.id] != null ? byBuilding[def.id] : 1;
  return Math.max(1, Math.round((Number(def.time) || 0) * mult));
}

function isActivePool(input, id) {
  if (id === 'farm' || id === 'wood' || id === 'gold' || id === 'stone' || id === 'build' || id === 'idle') return true;
  if (isBuildPool(id)) return !!buildDef(input, id);
  return FINITE_POOLS.includes(id) && !!input.pools[id] && input.pools[id].enabled;
}

function availablePools(input) {
  const out = ['farm', 'wood', 'gold', 'stone', 'build'];
  FINITE_POOLS.forEach(id => {
    if (input.pools[id] && input.pools[id].enabled) out.push(id);
  });
  (input.builds || []).forEach(b => {
    if (b.enabled) out.push(buildPoolOf(b.id));
  });
  out.push('idle');
  return out;
}

function createTimeline(patch = {}) {
  const base = clone(DEFAULT_TIMELINE);
  const src = patch || {};
  const merged = {
    ...base,
    ...src,
    techs: normalizeTechs(src.techs || base.techs),
    pools: clone(base.pools)
  };

  merged.horizonMinutes = Math.round(clamp(merged.horizonMinutes, 5, 60));
  merged.viewMinutes = Math.round(clamp(merged.viewMinutes, 5, Math.min(20, merged.horizonMinutes)));
  merged.startVillagers = Math.round(clamp(merged.startVillagers, 1, 30));
  merged.startFood = Math.round(clamp(merged.startFood, 0, 5000));
  merged.startWood = Math.round(clamp(merged.startWood, 0, 5000));
  merged.startGold = Math.round(clamp(merged.startGold, 0, 5000));
  merged.startStone = Math.round(clamp(merged.startStone, 0, 5000));
  merged.houseCap = Math.round(clamp(merged.houseCap, merged.startVillagers, 200));
  merged.efficiency = clamp(merged.efficiency, 0.60, 1.10);
  merged.farmTech = FARM_CAPACITY[merged.farmTech] ? merged.farmTech : 'none';
  merged.stopAtPop = Math.round(clamp(merged.stopAtPop, 1, 200));
  merged.trainingHoldUntil = Math.round(clamp(merged.trainingHoldUntil || 0, 0, 3600));
  merged.stopTrainingAt = merged.stopTrainingAt == null
    ? null
    : Math.round(clamp(merged.stopTrainingAt, 0, 3600));
  merged.ageMode = src.ageMode === 'actual' ? 'actual' : 'assume';
  merged.autoMilitaryUpgrades = src.autoMilitaryUpgrades !== false;
  merged.modifiers = normalizeModifiers(src.modifiers || base.modifiers);
  const rawAges = src.ages && typeof src.ages === 'object' ? src.ages : {};
  const normAge = value => {
    if (value == null || value === '') return null;
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    return Math.round(clamp(n, 0, 7200));
  };
  merged.ages = {
    feudal: normAge(rawAges.feudal),
    castle: normAge(rawAges.castle),
    imperial: normAge(rawAges.imperial)
  };
  const seenTechPlan = new Set();
  merged.techPlan = (Array.isArray(src.techPlan) ? src.techPlan : [])
    .map(item => {
      const raw = typeof item === 'string' ? { id: item } : (item || {});
      const id = String(raw.id || '');
      const def = RESEARCH_TECHS[id];
      if (!def) return null;
      const trigger = ['time', 'age', 'ageup'].includes(raw.trigger) ? raw.trigger : 'age';
      const triggerAge = ['dark', 'feudal', 'castle', 'imperial'].includes(raw.triggerAge)
        ? raw.triggerAge
        : def.age;
      return {
        id,
        trigger,
        start: Math.round(clamp(Number(raw.start) || 0, 0, 7200)),
        triggerAge
      };
    })
    .filter(item => {
      if (!item || seenTechPlan.has(item.id)) return false;
      seenTechPlan.add(item.id);
      return true;
    })
    .slice(0, RESEARCH_ORDER.length);
  const seenTcTechPlan = new Set();
  merged.tcTechPlan = (Array.isArray(src.tcTechPlan) ? src.tcTechPlan : [])
    .map(item => {
      const id = String(typeof item === 'string' ? item : (item && item.id) || '');
      const at = Math.round(clamp(Number(item && item.at) || 0, 0, 7200));
      return { id, at };
    })
    .filter(item => {
      if (!TC_TECHS[item.id] || seenTcTechPlan.has(item.id)) return false;
      seenTcTechPlan.add(item.id);
      return true;
    })
    .sort((a, b) => a.at - b.at)
    .slice(0, TC_TECH_ORDER.length);
  const seenMilitaryPlan = new Set();
  merged.militaryPlan = (Array.isArray(src.militaryPlan) ? src.militaryPlan : [])
    .map((raw, index) => {
      const item = typeof raw === 'string' ? { unit: raw } : (raw || {});
      const unit = String(item.unit || '');
      const def = MILITARY_UNITS[unit];
      if (!def) return null;
      let id = String(item.id || `mil${index + 1}`).replace(/[^a-z0-9_-]/gi, '').slice(0, 32);
      if (!id) id = `mil${index + 1}`;
      let suffix = 2;
      while (seenMilitaryPlan.has(id)) id = `mil${index + 1}-${suffix++}`;
      seenMilitaryPlan.add(id);
      const mode = item.mode === 'order' ? 'order' : 'target';
      const isOrder = mode === 'order';
      const trigger = isOrder
        ? 'time'
        : (['time', 'age', 'ageup'].includes(item.trigger) ? item.trigger : 'auto');
      const triggerAge = ['dark', 'feudal', 'castle', 'imperial'].includes(item.triggerAge)
        ? item.triggerAge
        : def.age;
      const start = Math.round(clamp(Number(item.start) || 0, 0, 7200));
      const qty = isOrder ? null : Math.round(clamp(Number(item.qty) || 1, 1, 50));
      const target = isOrder || item.target == null || item.target === ''
        ? null
        : Math.round(clamp(Number(item.target) || 0, 0, 7200));
      const end = isOrder && item.end != null && item.end !== ''
        ? Math.round(clamp(Number(item.end) || 0, 0, 7200))
        : null;
      const familyDef = MILITARY_FAMILIES.find(f => f.stages.some(st => st.unit === unit));
      const rawUpgrades = Array.isArray(item.upgrades) ? item.upgrades : [];
      const upgrades = familyDef
        ? familyDef.stages.map(st => st.tech).filter(t => t && rawUpgrades.includes(t))
        : [];
      return {
        id,
        mode,
        unit,
        family: familyDef ? familyDef.id : null,
        upgrades,
        qty,
        target,
        trigger,
        start,
        end,
        triggerAge
      };
    })
    .filter(Boolean)
    .slice(0, 50);
  merged.manualBirths = (Array.isArray(src.manualBirths) ? src.manualBirths : [])
    .map(m => ({
      time: Math.round(clamp(Number(m && m.time) || 0, 0, 7200)),
      target: m && m.target,
      inherit: !!(m && m.inherit)
    }))
    .filter(m => m.time >= 25)
    .sort((a, b) => a.time - b.time);

  ['sheep', 'berries', 'deer', 'boar'].forEach(id => {
    const p = src.pools && src.pools[id] ? src.pools[id] : base.pools[id];
    merged.pools[id] = {
      enabled: !!p.enabled,
      count: Math.round(clamp(p.count, 0, 20))
    };
  });
  const sheepMeat = merged.pools.sheep.enabled
    ? merged.pools.sheep.count * POOL_DEFS.sheep.perUnit : 0;
  const deerMeat = merged.pools.deer.enabled
    ? merged.pools.deer.count * POOL_DEFS.deer.perUnit : 0;
  const boarMeat = merged.pools.boar.enabled
    ? merged.pools.boar.count * POOL_DEFS.boar.perUnit : 0;
  const meatTotal = sheepMeat + deerMeat + boarMeat;
  merged.pools.meat = {
    enabled: meatTotal > 0,
    count: Math.round(clamp(meatTotal, 0, 10000))
  };
  if (!FINITE_POOLS.some(id => merged.pools[id].enabled)) {
    merged.pools.meat.enabled = true;
    if (merged.pools.meat.count < 1) merged.pools.meat.count = 800;
  }

  const rawBuilds = Array.isArray(src.builds) ? src.builds : base.builds;
  const seenBuilds = new Set();
  merged.builds = rawBuilds.map((raw, i) => {
    const id = String(raw && raw.id || `build${i + 1}`).replace(/[^a-z0-9_-]/gi, '').slice(0, 32) || `build${i + 1}`;
    if (seenBuilds.has(id)) return null;
    seenBuilds.add(id);
    const from = normalizePoolId(raw.from || 'wood');
    const retRaw = raw.returnTarget || raw.returnPool || 'auto';
    const ret = normalizePoolId(retRaw);
    const returnTarget = ret === 'auto' || ret === 'source' || isActivePool(merged, ret) ? ret : 'auto';
    const cost = {};
    ['food', 'wood', 'gold', 'stone'].forEach(k => {
      cost[k] = Math.round(clamp(Number(raw.cost && raw.cost[k]) || 0, 0, 2000));
    });
    const age = ['dark', 'feudal', 'castle', 'imperial'].includes(raw.age) ? raw.age : 'dark';
    const trigger = ['age', 'ageup'].includes(raw.trigger) ? raw.trigger : 'time';
    const triggerAge = ['dark', 'feudal', 'castle', 'imperial'].includes(raw.triggerAge)
      ? raw.triggerAge
      : age;
    const category = ['economic', 'military', 'defense', 'science', 'water', 'special'].includes(raw.category)
      ? raw.category
      : (raw.kind === 'economic' ? 'economic' : 'military');
    return {
      id,
      name: String(raw.name || id).slice(0, 24),
      cost,
      time: Math.round(clamp(Number(raw.time) || 20, 5, 600)),
      age,
      trigger,
      triggerAge,
      enabled: !!raw.enabled,
      visible: raw.visible !== false,
      auto: !!raw.auto,
      start: Math.round(clamp(Number(raw.start) || 0, 0, 3600)),
      from: isActivePool(merged, from) ? from : 'wood',
      count: Math.round(clamp(Number(raw.count) || 0, 0, 10)),
      qty: Math.round(clamp(Number(raw.qty) || 1, 1, 10)),
      returnTarget,
      returnPool: returnTarget === 'auto' || returnTarget === 'source' ? null : returnTarget,
      tcLocked: !!raw.tcLocked,
      kind: raw.kind === 'economic' ? 'economic' : 'military',
      relatedPool: normalizePoolId(raw.relatedPool || (raw.kind === 'economic' ? from : null)),
      requires: Array.isArray(raw.requires) ? raw.requires.map(String).slice(0, 4) : [],
      category,
      unique: !!raw.unique,
      civs: Array.isArray(raw.civs) ? raw.civs.map(String).slice(0, 4) : [],
      water: !!raw.water,
      upgrade: !!raw.upgrade,
      special: !!raw.special,
      unsupported: !!raw.unsupported,
      hint: String(raw.hint || '').slice(0, 80)
    };
  }).filter(Boolean);

  merged.startPool = normalizePoolId(merged.startPool);
  merged.birthPool = normalizePoolId(merged.birthPool);
  if (!isActivePool(merged, merged.startPool)) {
    merged.startPool = FINITE_POOLS.find(id => merged.pools[id].enabled) || 'farm';
  }
  if (!isActivePool(merged, merged.birthPool)) {
    merged.birthPool = merged.startPool;
  }

  const rawTargets = src.birthTargets && typeof src.birthTargets === 'object'
    ? src.birthTargets
    : {};
  merged.birthTargets = {};
  Object.keys(rawTargets).forEach(key => {
    const n = Math.round(Number(key));
    const id = normalizePoolId(rawTargets[key]);
    if (!(n >= 1 && n <= 200)) return;
    if (isActivePool(merged, id)) merged.birthTargets[n] = id;
  });

  merged.manualBirths = merged.manualBirths.map(m => ({
    ...m,
    target: normalizePoolId(m.target)
  }));

  merged.autoTrain = !!merged.autoTrain;
  merged.autoHouse = !!merged.autoHouse;
  merged.autoHouseResource = !!merged.autoHouseResource;
  merged.farmReseed = !!merged.farmReseed;

  const end = merged.horizonMinutes * 60;
  const rawMoves = Array.isArray(src.moves) ? src.moves : [];
  merged.moves = rawMoves.map((m, i) => ({
    id: String(m.id || `m${i + 1}`),
    t: Math.round(clamp(m.t, 0, end)),
    from: normalizePoolId(m.from),
    to: normalizePoolId(m.to),
    count: Math.round(clamp(m.count, 1, 50))
  })).filter(m =>
    m.from !== m.to &&
    isActivePool(merged, m.from) &&
    isActivePool(merged, m.to)
  ).sort((a, b) => a.t - b.t);

  return merged;
}

/* 每人每秒的有效采集率。科技按“起始已研究”处理，不校验前置。 */
function ratesFor(input, techs = input.techs, farmTech = input.farmTech) {
  const ratesState = EcoEngine.createState({
    total: 1,
    age: 4,
    foodSource: 'farm',
    efficiency: input.efficiency,
    farmTech,
    techs,
    alloc: { food: 0, wood: 1, gold: 0, stone: 0, other: 0 },
    trainVillagers: false,
    production: [],
    includeHousing: false,
    includeFarmReseed: false
  });
  const m = EcoEngine.getTechMultipliers(ratesState);
  const eff = input.efficiency;
  const carry = m.raw.carryOther * eff;
  const sheepWeight = (input.pools && input.pools.sheep && input.pools.sheep.enabled)
    ? input.pools.sheep.count * POOL_DEFS.sheep.perUnit : 0;
  const deerWeight = (input.pools && input.pools.deer && input.pools.deer.enabled)
    ? input.pools.deer.count * POOL_DEFS.deer.perUnit : 0;
  const boarWeight = (input.pools && input.pools.boar && input.pools.boar.enabled)
    ? input.pools.boar.count * POOL_DEFS.boar.perUnit : 0;
  const meatWeight = sheepWeight + deerWeight + boarWeight;
  const meatRate = meatWeight > 0
    ? (sheepWeight * FOOD_SOURCES.sheep.rate + (deerWeight + boarWeight) * FOOD_SOURCES.hunt.rate) / meatWeight
    : 0;
  return {
    meat: meatRate * carry,
    berries: FOOD_SOURCES.berries.rate * carry,
    farm: FOOD_SOURCES.farm.rate * m.raw.carryFarm * eff,
    wood: BASE_RATES.wood * m.wood * eff,
    gold: BASE_RATES.gold * m.gold * eff,
    stone: BASE_RATES.stone * m.stone * eff,
    idle: 0
  };
}

function makeContext(input) {
  const pools = {};
  const remaining = {};
  const idlePools = {};
  POOL_ORDER.forEach(id => {
    pools[id] = 0;
    idlePools[id] = 0;
    if (POOL_DEFS[id].finite) {
      const p = input.pools[id];
      remaining[id] = p.enabled ? p.count * POOL_DEFS[id].perUnit : 0;
    }
  });
  const builds = {};
  (input.builds || []).forEach(b => {
    if (!b.enabled) return;
    const pool = buildPoolOf(b.id);
    pools[pool] = 0;
    const qty = clamp(b.qty || 1, 1, 10);
    builds[b.id] = {
      def: b,
      pool,
      qty,
      sites: Array.from({ length: qty }, (_, index) => ({
        index,
        started: false,
        paid: false,
        progress: 0,
        builders: 0,
        done: false,
        startedAt: null,
        doneAt: null
      })),
      started: false,
      paid: false,
      failed: false,
      rejected: false,
      rejectedReason: '',
      delayedReported: false,
      blocked: false,
      blockedReason: '',
      warnedShort: false,
      originPool: b.from,
      progress: 0,
      startedAt: null,
      doneAt: null
    };
  });
  const initialTechs = { ...input.techs };
  const farmRank = ['none', 'collar', 'plow', 'rotation'].indexOf(input.farmTech);
  if (farmRank >= 1) initialTechs.collar = true;
  if (farmRank >= 2) initialTechs.plow = true;
  if (farmRank >= 3) initialTechs.rotation = true;
  return {
    input,
    rates: ratesFor(input, initialTechs, input.farmTech),
    techs: initialTechs,
    farmTech: input.farmTech,
    techPlan: input.techPlan.map(item => ({ ...item })),
    techTasks: [],
    buildingTasks: [],
    techWarned: {},
    techRejected: {},
    tcTechPlan: input.tcTechPlan.map(item => ({ ...item })),
    tcTechTask: null,
    tcTechs: {
      loom: false,
      wheelbarrow: !!input.techs.wb,
      handCart: !!input.techs.hc,
      townWatch: false,
      townPatrol: false
    },
    tcTechWarned: {},
    tcTechRejected: {},
    militaryPlan: input.militaryPlan.map(item => ({ ...item })),
    unitTasks: [],
    units: Object.fromEntries(MILITARY_ORDER.map(id => [id, 0])),
    militaryPop: 0,
    unitDone: new Set(),
    unitProgress: {},
    unitRejected: {},
    stock: {
      food: input.startFood,
      wood: input.startWood,
      gold: input.startGold,
      stone: input.startStone
    },
    pop: input.startVillagers,
    houseCap: input.houseCap,
    pools,
    remaining,
    idlePools,
    builds,
    completedBuilds: {},
    age: 'dark',
    ageTask: null,
    training: null,
    houseTask: null,
    trainCount: 0,
    manualDone: new Set(),
    lastBirthPool: input.birthPool,
    events: [],
    warnings: [],
    segments: [],
    frames: [],
    samples: [],
    births: [],
    depletions: [],
    farmPlots: [],
    farmNextId: 1,
    farmWarnedWood: false,
    farmStalled: false
  };
}

function payBuildCost(ctx, id, t) {
  const b = ctx.builds[id];
  if (!b) return false;
  const cost = b.def.cost || {};
  for (const k of ['food', 'wood', 'gold', 'stone']) {
    if ((cost[k] || 0) > ctx.stock[k] + 1e-9) return false;
  }
  for (const k of ['food', 'wood', 'gold', 'stone']) {
    ctx.stock[k] -= cost[k] || 0;
  }
  b.paid = true;
  b.started = true;
  b.startedAt = t;
  ctx.events.push({
    t,
    kind: 'build_start',
    build: id,
    label: `开始建造${b.def.name}（${Object.entries(cost).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`).join(' + ')}）`
  });
  return true;
}

function buildTriggerAt(ctx, def) {
  return planTriggerAt(ctx, {
    trigger: def.trigger,
    start: def.start,
    age: def.age,
    triggerAge: def.triggerAge || def.age
  });
}

function buildBlockReason(ctx, def, t) {
  if (!ageReachedCtx(ctx, def.age, t)) {
    return `未到${AGE_NAMES[def.age] || '指定'}时代`;
  }
  const gate = buildTriggerAt(ctx, def);
  if (gate == null) return `等待${triggerLabel(def)}`;
  if (t < gate) return `等待${triggerLabel(def)}`;
  for (const req of def.requires || []) {
    if (!ctx.completedBuilds[req]) {
      const rd = (ctx.input.builds || []).find(x => x.id === req);
      return `缺少前置：${rd ? rd.name : req}`;
    }
  }
  return '';
}

function rejectBuildPlan(ctx, b, t, reason) {
  if (!b || b.rejected || b.started || b.done) return;
  b.rejected = true;
  b.rejectedReason = reason;
  b.blocked = true;
  b.blockedReason = reason;
  ctx.events.push({
    t,
    kind: 'warning',
    warningKind: 'plan_rejected',
    planType: 'build',
    build: b.def.id,
    label: `${b.def.name}计划被拒绝：${reason}`
  });
}

function noteBuildDelay(ctx, b, t, gate) {
  if (!b || b.delayedReported || gate == null || t <= gate) return;
  b.delayedReported = true;
  ctx.events.push({
    t,
    kind: 'warning',
    warningKind: 'plan_delayed',
    planType: 'build',
    build: b.def.id,
    late_by: t - gate,
    label: `${b.def.name}计划顺延 ${Math.round(t - gate)} 秒开始`
  });
}

function totalPop(ctx) {
  return (ctx.pop || 0) + (ctx.militaryPop || 0);
}

function canAffordCost(ctx, cost) {
  return ['food', 'wood', 'gold', 'stone'].every(k => (cost && cost[k] || 0) <= ctx.stock[k] + 1e-9);
}

function payBuildSite(ctx, b, site, t) {
  if (!canAffordCost(ctx, b.def.cost)) return false;
  ['food', 'wood', 'gold', 'stone'].forEach(k => {
    ctx.stock[k] -= (b.def.cost && b.def.cost[k]) || 0;
  });
  site.started = true;
  site.paid = true;
  site.startedAt = t;
  b.started = true;
  b.paid = true;
  if (b.startedAt == null) b.startedAt = t;
  const n = b.sites.filter(s => s.started).length;
  ctx.events.push({
    t,
    kind: 'build_start',
    build: b.def.id,
    site: site.index,
    label: `开始建造${b.def.name}${b.qty > 1 ? `（${n}/${b.qty}）` : ''}`
  });
  return true;
}

function startBuildSites(ctx, b, t) {
  if (!b || b.done) return;
  const workers = ctx.pools[b.pool] || 0;
  let active = b.sites.filter(s => s.started && !s.done).length;
  const unstarted = b.sites.filter(s => !s.started && !s.done);
  while (unstarted.length && workers > active) {
    const site = unstarted.shift();
    if (!payBuildSite(ctx, b, site, t)) {
      b.blocked = true;
      b.blockedReason = '资源不足';
      if (!b.warnedSiteShort) {
        b.warnedSiteShort = true;
        ctx.events.push({
          t,
          kind: 'warning',
          warningKind: 'build_short',
          label: `资源不足，无法继续建造${b.def.name}${b.qty > 1 ? `（第 ${site.index + 1}/${b.qty} 座）` : ''}`
        });
      }
      break;
    }
    b.warnedSiteShort = false;
    active += 1;
    b.blocked = false;
    b.blockedReason = '';
  }
  if (!b.done && workers <= 0) {
    b.blocked = true;
    b.blockedReason = '建造池无人';
  }
}

function startBuild(ctx, id, t, count = 0, fromPool = null) {
  const b = ctx.builds[id];
  if (!b || b.done) return !!b && b.done;
  if (!b.started) {
    const blocked = buildBlockReason(ctx, b.def, t);
    if (blocked) {
      b.blocked = true;
      b.blockedReason = blocked;
      return false;
    }
    if (count > 0 && !canAffordCost(ctx, b.def.cost)) {
      b.blocked = true;
      b.blockedReason = '资源不足';
      if (!b.warnedShort) {
        b.warnedShort = true;
        ctx.events.push({
          t,
          kind: 'warning',
          warningKind: 'build_short',
          label: `资源不足，暂时无法开始建造${b.def.name}`
        });
      }
      return false;
    }
    if (count > 0 && fromPool) {
      const available = ctx.pools[fromPool] || 0;
      if (available < count) {
        b.blocked = true;
        b.blockedReason = `等待目标池村民：需要 ${count} 人，当前 ${available} 人`;
        if (!b.warnedSource) {
          b.warnedSource = true;
          ctx.events.push({
            t,
            kind: 'warning',
            warningKind: 'build_wait_source',
            label: `建造${b.def.name}等待目标池村民：需要 ${count} 人，当前 ${available} 人`
          });
        }
        return false;
      }
      const take = count;
      ctx.pools[fromPool] -= take;
      if (ctx.idlePools[fromPool]) {
        ctx.idlePools[fromPool] = Math.max(0, ctx.idlePools[fromPool] - take);
      }
      ctx.pools[b.pool] += take;
      b.originPool = fromPool;
      b.warnedSource = false;
    }
    b.started = true;
    b.startedAt = t;
    if (fromPool) b.originPool = fromPool;
  }
  startBuildSites(ctx, b, t);
  return true;
}

function syncBuildWorkers(ctx, b) {
  if (!b || !b.started || b.done) return;
  const pool = b.pool;
  const target = Math.max(0, Math.round(Number(b.def.count) || 0));
  const current = Math.max(0, Math.round(ctx.pools[pool] || 0));
  if (current > target) return;
  if (current < target && b.def.from && ctx.pools[b.def.from] != null) {
    const add = Math.min(target - current, Math.max(0, Math.round(ctx.pools[b.def.from] || 0)));
    if (add > 0) {
      ctx.pools[b.def.from] -= add;
      if (ctx.idlePools[b.def.from]) {
        ctx.idlePools[b.def.from] = Math.max(0, ctx.idlePools[b.def.from] - add);
      }
      ctx.pools[pool] = current + add;
      b.originPool = b.originPool || b.def.from;
    }
  }
}

function tryStartBuilds(ctx, t) {
  (ctx.input.builds || []).forEach(def => {
    const b = ctx.builds[def.id];
    if (!b || b.started || b.done || b.rejected) return;
    const gate = buildTriggerAt(ctx, def);
    const isTime = (def.trigger || 'time') === 'time';

    // 精确时刻：错过/当场不满足条件 -> 拒绝，不再自动等待。
    if (isTime && gate != null && t > gate) {
      rejectBuildPlan(ctx, b, t, `已超过指定时刻 ${Math.round(gate)} 秒`);
      return;
    }

    const reason = buildBlockReason(ctx, def, t);
    if (reason) {
      // 精确时刻：到点仍不满足就拒绝；到点前继续等。
      if (isTime && gate != null && t >= gate) {
        rejectBuildPlan(ctx, b, t, reason);
        return;
      }
      b.blocked = reason !== `等待指定时刻 ${Math.round(Number(def.start) || 0)} 秒`;
      b.blockedReason = reason;
      if (!b.blocked) b.waitingTrigger = true;
      return;
    }
    if (!def.count) {
      if (isTime && gate != null && t >= gate) {
        rejectBuildPlan(ctx, b, t, '未分配建造人数');
        return;
      }
      b.blocked = true;
      b.blockedReason = '未分配建造人数';
      return;
    }

    if (isTime && gate != null && t === gate) {
      if (!startBuild(ctx, def.id, t, def.count, def.from)) {
        rejectBuildPlan(ctx, b, t, b.blockedReason || '条件未满足');
      }
      return;
    }

    if (startBuild(ctx, def.id, t, def.count, def.from)) {
      b.waitingTrigger = false;
      noteBuildDelay(ctx, b, t, gate);
    }
  });
}

function advanceBuilds(ctx, t) {
  Object.values(ctx.builds).forEach(b => {
    if (!b.started || b.done) return;
    syncBuildWorkers(ctx, b);
    const workers = ctx.pools[b.pool] || 0;
    if (!workers) {
      b.blocked = true;
      b.blockedReason = '建造池无人';
      b.progress = b.sites.reduce((a, s) => a + s.progress, 0) / b.qty;
      return;
    }
    startBuildSites(ctx, b, t);
    const active = b.sites.filter(s => s.started && !s.done);
    if (!active.length) {
      b.blocked = true;
      if (!b.blockedReason) b.blockedReason = '资源不足';
      b.progress = b.sites.reduce((a, s) => a + s.progress, 0) / b.qty;
      return;
    }
    b.blocked = false;
    b.blockedReason = '';
    active.forEach(site => { site.builders = 0; });
    for (let i = 0; i < workers; i++) active[i % active.length].builders += 1;
    const buildTime = buildingSeconds(b.def, ctx.input);
    active.forEach(site => {
      if (site.done) return;
      site.progress += (1 / buildTime) * buildSpeed(site.builders);
      if (site.progress + 1e-9 >= 1) {
        site.progress = 1;
        site.done = true;
        site.doneAt = t;
        site.builders = 0;
        const done = b.sites.filter(s => s.done).length;
        ctx.events.push({
          t,
          kind: 'build_site_done',
          build: b.def.id,
          site: site.index,
          label: `${b.def.name}（${done}/${b.qty}）完成`
        });
      }
    });
    b.progress = b.sites.reduce((a, s) => a + s.progress, 0) / b.qty;
    if (b.sites.every(s => s.done)) {
      b.progress = 1;
      b.done = true;
      b.doneAt = t;
      ctx.pools[b.pool] = 0;
      ctx.events.push({
        t,
        kind: 'build_done',
        build: b.def.id,
        label: `${b.def.name}${b.qty > 1 ? ` ×${b.qty}` : ''}完成`
      });
      ctx.completedBuilds[b.def.id] = t;
      let dest = b.def.returnTarget || 'auto';
      if (dest === 'auto') {
        dest = b.def.kind === 'economic' && b.def.relatedPool ? b.def.relatedPool : (b.originPool || b.def.from);
      } else if (dest === 'source') {
        dest = b.originPool || b.def.from;
      }
      if (!isActivePool(ctx.input, dest)) dest = 'farm';
      distribute(ctx, dest, workers, t, 'build_return');
      return;
    }
    startBuildSites(ctx, b, t);
  });
}

/* 把一个或多个人放进目标池；目标池已耗尽时走 exits。 */
function distribute(ctx, fromPool, count, t, reason) {
  const destinations = {};
  let first = null;
  if (count <= 0) return { redirected: false, destinations, first };
  const queue = [{ to: fromPool, count }];
  let redirected = false;
  let guard = 0;
  while (queue.length && guard++ < 100) {
    const item = queue.shift();
    const id = item.to;
    const n = item.count;
    if (!n) continue;
    const def = poolDef(ctx.input, id);
    if (!def) continue;
    if (isBuildPool(id)) {
      const bid = buildIdOf(id);
      const b = ctx.builds[bid];
      if (!b || b.done) {
        ctx.pools.idle += n;
        continue;
      }
      if (!b.started && !startBuild(ctx, bid, t, 0, fromPool)) {
        ctx.pools.idle += n;
        continue;
      }
      ctx.pools[id] += n;
      startBuildSites(ctx, b, t);
      destinations[id] = (destinations[id] || 0) + n;
      if (!first) first = id;
      continue;
    }
    if (def.finite && ctx.remaining[id] <= 1e-9) {
      redirected = true;
      if (id === 'meat' || id === 'berries') {
        // 肉/浆果耗尽：人仍留在原食物池，但没有产出。
        ctx.pools[id] += n;
        ctx.idlePools[id] += n;
        destinations[id] = (destinations[id] || 0) + n;
        if (!first) first = id;
      } else {
        const rules = EXIT_RULES[id] || [{ to: 'idle' }];
        let left = n;
        rules.forEach(rule => {
          if (left <= 0) return;
          const take = rule.count == null ? left : Math.min(left, rule.count);
          queue.push({ to: rule.to, count: take });
          left -= take;
        });
        if (left > 0) queue.push({ to: 'idle', count: left });
      }
    } else {
      ctx.pools[id] += n;
      destinations[id] = (destinations[id] || 0) + n;
      if (!first) first = id;
    }
  }
  if (redirected) {
    ctx.events.push({
      t,
      kind: 'redirect',
      label: `${reason === 'birth' ? '新村民' : '人员'}进入已耗尽的${(poolDef(ctx.input, fromPool) || { name: fromPool }).name}池，按规则转出`,
      pool: fromPool
    });
  }
  return { redirected, destinations, first };
}

function deplete(ctx, id, t) {
  const people = ctx.pools[id];
  ctx.remaining[id] = 0;

  if (id === 'meat' || id === 'berries') {
    // 食物池耗尽后，人仍留在这个池里，只是闲置。
    ctx.idlePools[id] = people;
    ctx.depletions.push({ t, pool: id, people });
    ctx.events.push({
      t,
      kind: 'idle',
      pool: id,
      people,
      label: `${POOL_DEFS[id].name}耗尽，${people} 人留在食物池闲置`
    });
    return;
  }

  ctx.pools[id] = 0;
  ctx.idlePools[id] = 0;
  ctx.depletions.push({ t, pool: id, people });
  ctx.events.push({
    t,
    kind: 'deplete',
    pool: id,
    people,
    label: `${POOL_DEFS[id].name}耗尽${people ? `，${people} 人按规则转出` : ''}`
  });
  if (people > 0) distribute(ctx, id, people, t, 'deplete');
}

function farmCapacity(ctx) {
  const tech = ctx && ctx.farmTech != null ? ctx.farmTech : (ctx && ctx.input ? ctx.input.farmTech : 'none');
  return FARM_CAPACITY[tech] || FARM_CAPACITY.none;
}

function farmActiveCount(ctx, t) {
  return ctx.farmPlots.filter(p => p.remaining > 1e-9 || p.readyAt > t).length;
}

function farmFreePlots(ctx, t) {
  return ctx.farmPlots.filter(p => !p.assigned && p.remaining > 1e-9 && p.readyAt <= t);
}

function farmCanAccept(ctx, count, t) {
  const free = ctx.farmPlots.filter(p => !p.assigned && (p.remaining > 1e-9 || p.readyAt > t)).length;
  const missing = Math.max(0, count - free);
  return missing === 0 || ctx.stock.wood + 1e-9 >= missing * FARM_COST;
}

function warnFarmWood(ctx, t, detail) {
  if (ctx.farmWarnedWood) return;
  ctx.farmWarnedWood = true;
  ctx.events.push({
    t,
    kind: 'warning',
    warningKind: 'farm_wood_short',
    label: detail || '木材不足，无法开田/复耕'
  });
}

function seedFarm(ctx, t, reason) {
  if (ctx.stock.wood + 1e-9 < FARM_COST) {
    warnFarmWood(ctx, t, '木材不足，无法开田');
    return null;
  }
  const abandoned = ctx.farmPlots.find(p => p.remaining <= 1e-9 && p.readyAt <= t);
  const capacity = farmCapacity(ctx);
  if (abandoned) {
    abandoned.remaining = capacity;
    abandoned.readyAt = t + FARM_TIME;
    abandoned.startedAt = t;
    abandoned.assigned = false;
  } else {
    ctx.farmPlots.push({
      id: `farm${ctx.farmNextId++}`,
      remaining: capacity,
      readyAt: t + FARM_TIME,
      startedAt: t,
      assigned: false
    });
  }
  ctx.stock.wood -= FARM_COST;
  ctx.events.push({
    t,
    kind: 'farm_seed',
    label: `开田${reason ? `（${reason}）` : ''}：消耗 ${FARM_COST} 木材，${FARM_TIME} 秒后可用`
  });
  return abandoned || ctx.farmPlots[ctx.farmPlots.length - 1];
}

function updateFarms(ctx, t) {
  // 移除无效/已耗尽的分配。
  ctx.farmPlots.forEach(p => {
    if (p.assigned && p.remaining <= 1e-9 && p.readyAt <= t) p.assigned = false;
  });
  let farmers = Math.max(0, (ctx.pools.farm || 0) - (ctx.idlePools.farm || 0));
  let assigned = ctx.farmPlots.filter(p => p.assigned);
  if (assigned.length > farmers) {
    // 抽调时优先离开剩余食物最少的田。
    assigned.sort((a, b) => a.remaining - b.remaining);
    assigned.slice(farmers).forEach(p => { p.assigned = false; });
  }
  assigned = ctx.farmPlots.filter(p => p.assigned);
  const idle = ctx.farmPlots
    .filter(p => !p.assigned && p.remaining > 1e-9 && p.readyAt <= t)
    .sort((a, b) => a.remaining - b.remaining);
  while (assigned.length < farmers && idle.length) {
    const p = idle.shift();
    p.assigned = true;
    assigned.push(p);
  }
  // 田不够时按需开田；田多于农夫时不开。
  while (assigned.length < farmers) {
    if (farmActiveCount(ctx, t) >= farmers) break;
    const p = seedFarm(ctx, t, '自动开田');
    if (!p) {
      // 木材不足：无法开田的农夫进入建筑池等待，而不是留在农田空转。
      const waiting = Math.max(0, farmers - assigned.length);
      if (waiting > 0) {
        const idleFarm = ctx.idlePools.farm || 0;
        ctx.idlePools.farm = Math.max(0, idleFarm - Math.min(idleFarm, waiting));
        ctx.pools.farm -= waiting;
        ctx.pools.build = (ctx.pools.build || 0) + waiting;
        warnFarmWood(ctx, t, `木材不足，${waiting} 名农夫进入建筑池等待开田`);
      }
      break;
    }
    p.assigned = true;
    assigned.push(p);
  }
  if (ctx.stock.wood + 1e-9 >= FARM_COST) ctx.farmWarnedWood = false;
}

function produceFarms(ctx, t) {
  const capacity = farmCapacity(ctx);
  ctx.farmPlots.slice().forEach(p => {
    if (!p.assigned || p.readyAt > t || p.remaining <= 1e-9) return;
    const take = Math.min(ctx.rates.farm, p.remaining);
    p.remaining -= take;
    ctx.stock.food += take;
    if (p.remaining > 1e-9) return;

    // 这块田耗尽：尝试原地复耕；否则农夫进入建筑池待命。
    if (ctx.input.farmReseed && ctx.stock.wood + 1e-9 >= FARM_COST) {
      ctx.stock.wood -= FARM_COST;
      p.remaining = capacity;
      p.readyAt = t + FARM_TIME;
      p.startedAt = t;
      p.assigned = true;
      ctx.events.push({ t, kind: 'farm_reseed', label: `自动复耕：消耗 ${FARM_COST} 木材，${FARM_TIME} 秒后可用` });
    } else {
      const reason = ctx.input.farmReseed ? '木材不足，无法复耕' : '未开启自动复耕';
      p.assigned = false;
      if (ctx.pools.farm > 0) {
        ctx.pools.farm -= 1;
        ctx.pools.build = (ctx.pools.build || 0) + 1;
      }
      ctx.events.push({
        t,
        kind: 'warning',
        warningKind: 'farm_wood_short',
        label: `农田耗尽，${reason}，1 名农夫进入建筑池待命`
      });
      ctx.depletions.push({ t, pool: 'farm', people: 1 });
    }
  });
}

function produce(ctx, t) {
  const stock = ctx.stock;
  const rates = ctx.rates;
  const depleted = [];

  POOL_ORDER.forEach(id => {
    const n = Math.max(0, ctx.pools[id] - (ctx.idlePools[id] || 0));
    if (!n) return;
    const def = POOL_DEFS[id];
    if (def.finite) {
      const raw = n * rates[id];
      const take = Math.min(raw, ctx.remaining[id]);
      ctx.remaining[id] -= take;
      stock.food += take;
      if (ctx.remaining[id] <= 1e-9) depleted.push(id);
    } else if (id === 'farm') {
      // 农田按每块田的剩余食物单独结算，见 produceFarms()。
      return;
    } else if (id === 'wood' || id === 'gold' || id === 'stone') {
      stock[id] += n * rates[id];
    }
  });

  produceFarms(ctx, t);

  // 多个池可能在同一个 tick 耗尽；先产出再转人。
  depleted.forEach(id => deplete(ctx, id, t + 1));
  if (depleted.length) ctx.farmStalled = false;
}

function ageCostText(cost) {
  const names = { food: '食物', wood: '木材', gold: '黄金', stone: '石头' };
  return ['food', 'wood', 'gold', 'stone']
    .filter(k => cost && cost[k])
    .map(k => `${cost[k]} ${names[k]}`)
    .join(' + ');
}

function pendingManualBirthAt(ctx, t) {
  return (ctx.input.manualBirths || [])
    .some(m => m.time - VILL_TIME === t && !ctx.manualDone.has(m));
}

/* 下一个要真实升级的时代；input.ages 里填的是“目标完成时刻”。 */
function nextAgePlan(ctx) {
  if (ctx.input.ageMode !== 'actual' || ctx.ageTask) return null;
  const age = NEXT_AGE[ctx.age];
  if (!age) return null;
  const def = AGE_DEFS[age];
  const target = ctx.input.ages && ctx.input.ages[age];
  if (target == null || !def) return null;
  return {
    age,
    def,
    target: Number(target),
    startAt: Math.max(0, Number(target) - def.time)
  };
}

/* 已排定时刻的 TC 科技，从开始前 25 秒起让自动出农让路，保证到点 TC 空闲。 */
function tcTechReservation(ctx, t) {
  const next = (ctx.tcTechPlan || [])
    .filter(item => !ctx.tcTechs[item.id] && !ctx.tcTechRejected[item.id])
    .sort((a, b) => a.at - b.at)[0];
  if (!next) return false;
  return t >= next.at - VILL_TIME && t < next.at;
}

/* actual 模式下，计划升时代前的 25 秒起，自动出农给升级让路。 */
function ageReservation(ctx, t) {
  const plan = nextAgePlan(ctx);
  if (!plan) return false;
  // 建筑前置没满足时不要空占 TC，否则会白停自动出农。
  if (!agePrereqStatus(ctx, plan.age, t).met) return false;
  return t >= plan.startAt - VILL_TIME;
}

function tryStartAge(ctx, t) {
  const plan = nextAgePlan(ctx);
  if (!plan || t < plan.startAt) return false;
  if (ctx.training || ctx.tcTechTask) return false;
  // 同一 tick 有手动出生档案时，手动出农优先；升级下一 tick 再试。
  if (pendingManualBirthAt(ctx, t)) return false;

  const prereq = agePrereqStatus(ctx, plan.age, t);
  if (!prereq.met) {
    if (ctx.ageWarnedPrereq !== plan.age) {
      ctx.ageWarnedPrereq = plan.age;
      ctx.events.push({
        t,
        kind: 'warning',
        warningKind: 'age_prereq',
        age: plan.age,
        label: `升${plan.def.name}需要 ${prereq.need} 个${prereq.label}（当前 ${prereq.count} 个）`
      });
    }
    return false;
  }

  const cost = plan.def.cost;
  if (!canAffordCost(ctx, cost)) {
    if (ctx.ageWarnedAge !== plan.age) {
      ctx.ageWarnedAge = plan.age;
      ctx.events.push({
        t,
        kind: 'warning',
        warningKind: 'age_short',
        age: plan.age,
        label: `目标 ${plan.def.name} 资源不足（需要 ${ageCostText(cost)}）`
      });
    }
    return false;
  }

  ['food', 'wood', 'gold', 'stone'].forEach(k => {
    ctx.stock[k] -= cost[k] || 0;
  });
  const lateBy = Math.max(0, t - plan.startAt);
  ctx.ageTask = {
    age: plan.age,
    start: t,
    end: t + plan.def.time,
    target: plan.target,
    cost: { ...cost }
  };
  ctx.segments.push({
    start: t,
    end: t + plan.def.time,
    kind: 'age',
    age: plan.age,
    color: '#d8b56a'
  });
  ctx.events.push({
    t,
    kind: 'age_start',
    age: plan.age,
    target: plan.target,
    start: t,
    end: t + plan.def.time,
    late_by: lateBy,
    label: `开始升级${plan.def.name}（${ageCostText(cost)}，${plan.def.time} 秒）`
  });
  if (lateBy > 0) {
    ctx.events.push({
      t,
      kind: 'warning',
      warningKind: 'age_late',
      age: plan.age,
      label: `${plan.def.name}目标晚 ${lateBy} 秒：TC 或资源未就绪`
    });
  }
  return true;
}

function completeAge(ctx, t) {
  if (!ctx.ageTask || ctx.ageTask.end > t) return false;
  const task = ctx.ageTask;
  ctx.ageTask = null;
  ctx.age = task.age;
  ctx.ageWarnedAge = null;
  ctx.ageWarnedPrereq = null;
  ctx.events.push({
    t,
    kind: 'age_complete',
    age: task.age,
    target: task.target,
    label: `${AGE_NAMES[task.age]}时代到达`
  });
  return true;
}

function techCost(def) {
  const out = { food: 0, wood: 0, gold: 0, stone: 0 };
  Object.keys(def.cost || {}).forEach(k => {
    out[TECH_COST_KEYS[k] || k] = def.cost[k] || 0;
  });
  return out;
}

function techCostText(def) {
  return ageCostText(techCost(def));
}

function buildingSites(ctx, type, t) {
  const out = [];
  Object.values(ctx.builds || {}).forEach(b => {
    if (buildTypeOf(b.def) !== type) return;
    (b.sites || []).forEach((site, index) => {
      if (!site.done) return;
      if (site.doneAt != null && site.doneAt > t) return;
      out.push({
        buildingId: b.def.id,
        buildingName: b.def.name,
        index,
        key: `${b.def.id}#${index}`
      });
    });
  });
  return out;
}

function freeBuildingSites(ctx, type, t) {
  const busy = new Set((ctx.buildingTasks || []).map(task => task.siteKey).filter(Boolean));
  return buildingSites(ctx, type, t).filter(site => !busy.has(site.key));
}

function techSlots(ctx, type, t) {
  return buildingSites(ctx, type, t).length;
}

function techBuildingCounts(ctx, t) {
  const out = {};
  Object.keys(RESEARCH_GROUPS).forEach(type => { out[type] = techSlots(ctx, type, t); });
  return out;
}

function techPlanItem(ctx, id) {
  return (ctx.input.techPlan || []).find(item => item && item.id === id) || null;
}

function techTriggerAt(ctx, item) {
  return planTriggerAt(ctx, item);
}

function techBlockedReason(ctx, id, t) {
  const def = RESEARCH_TECHS[id];
  if (!def) return { reason: 'unknown', label: '未知科技' };
  if (def.deferred) return { reason: 'deferred', label: '军事系统后开放' };
  const item = techPlanItem(ctx, id);
  if (!item) return { reason: 'unplanned', label: '未加入科技计划' };
  if (ctx.techRejected && ctx.techRejected[id]) return { reason: 'rejected', label: ctx.techRejected[id] };
  if (!ageReachedCtx(ctx, def.age, t)) return { reason: 'age', label: `需要到达${AGE_NAMES[def.age] || '指定'}时代` };
  const missing = (def.requires || []).find(req => !ctx.techs[req]);
  if (missing) {
    const req = RESEARCH_TECHS[missing];
    return { reason: 'requires', label: `需要先研究${req ? req.name : missing}`, missing };
  }
  const gate = techTriggerAt(ctx, item);
  if (gate == null || t < gate) {
    return { reason: 'trigger', label: `等待${triggerLabel(item)}` };
  }

  if (techSlots(ctx, def.building, t) <= 0) return { reason: 'building', label: `需要${TECH_BUILDING_NAMES[def.building]}` };
  if (!freeBuildingSites(ctx, def.building, t).length) return { reason: 'busy', label: '建筑研究位已占用' };
  if (!canAffordCost(ctx, techCost(def))) return { reason: 'resource', label: '等待资源' };
  return null;
}

function rejectTechPlan(ctx, id, t, reason) {
  if (!id || (ctx.techRejected && ctx.techRejected[id])) return;
  const def = RESEARCH_TECHS[id];
  ctx.techRejected = ctx.techRejected || {};
  ctx.techRejected[id] = reason;
  ctx.events.push({
    t,
    kind: 'warning',
    warningKind: 'plan_rejected',
    planType: 'tech',
    tech: id,
    label: `${def ? def.name : id}计划被拒绝：${reason}`
  });
}

function noteTechDelay(ctx, id, t, gate) {
  const def = RESEARCH_TECHS[id];
  if (!def || gate == null || t <= gate) return;
  const key = `delay:${id}`;
  ctx.techWarned = ctx.techWarned || {};
  if (ctx.techWarned[key]) return;
  ctx.techWarned[key] = true;
  ctx.events.push({
    t,
    kind: 'warning',
    warningKind: 'plan_delayed',
    planType: 'tech',
    tech: id,
    late_by: t - gate,
    label: `${def.name}计划顺延 ${Math.round(t - gate)} 秒开始`
  });
}

function warnTechWait(ctx, id, block, t) {
  if (!block) return;
  if (ctx.techWarned[id] === block.reason) return;
  ctx.techWarned[id] = block.reason;
  const def = RESEARCH_TECHS[id];
  ctx.events.push({
    t,
    kind: 'warning',
    warningKind: 'tech_wait',
    tech: id,
    label: `${def.name}等待：${block.label}`
  });
}

const ECO_TECH_BUILDINGS = new Set(['lumber', 'mill', 'mining']);
function isEconomicTech(id) {
  const def = RESEARCH_TECHS[id];
  return !!(def && ECO_TECH_BUILDINGS.has(def.building));
}
function isEconomicTcTech(id) {
  return id === 'wheelbarrow' || id === 'handCart';
}

function tryStartTechs(ctx, t, filter) {
  const plan = ctx.input.techPlan || [];
  if (!plan.length) return false;
  let started = false;
  plan.forEach(item => {
    const id = item && item.id;
    const def = RESEARCH_TECHS[id];
    if (!def || def.deferred || ctx.techs[id]) return;
    if (filter && !filter(id)) return;
    if (ctx.techRejected && ctx.techRejected[id]) return;
    if ((ctx.techTasks || []).some(task => task.id === id)) return;

    const gate = techTriggerAt(ctx, item);
    const isTime = (item.trigger || 'auto') === 'time';
    if (isTime) {
      if (gate != null && t > gate) {
        rejectTechPlan(ctx, id, t, `已超过指定时刻 ${Math.round(gate)} 秒`);
        return;
      }
      if (gate != null && t < gate) return;
    } else if (item.trigger !== 'auto' && (gate == null || t < gate)) {
      return;
    }

    const block = techBlockedReason(ctx, id, t);
    if (block) {
      if (isTime && gate != null && t === gate) {
        rejectTechPlan(ctx, id, t, block.label);
        return;
      }
      // 缺建筑/未到时代由 frame.techStates 常驻展示，避免每项都在 t=0 刷警报。
      if (block.reason === 'resource' || block.reason === 'busy') warnTechWait(ctx, id, block, t);
      return;
    }
    const cost = techCost(def);
    const site = freeBuildingSites(ctx, def.building, t)[0];
    if (!site) {
      if (isTime && gate != null && t === gate) rejectTechPlan(ctx, id, t, '建筑研究位已占用');
      return;
    }
    ['food', 'wood', 'gold', 'stone'].forEach(k => { ctx.stock[k] -= cost[k] || 0; });
    const task = {
      id,
      name: def.name,
      building: def.building,
      siteKey: site.key,
      siteIndex: site.index,
      buildingId: site.buildingId,
      buildingName: site.buildingName,
      start: t,
      end: t + def.time,
      cost: { ...cost }
    };
    ctx.techTasks.push(task);
    ctx.buildingTasks.push(task);
    ctx.techWarned[id] = null;
    ctx.segments.push({
      start: t,
      end: t + def.time,
      kind: 'tech',
      tech: id,
      building: def.building,
      color: '#8fbf7a'
    });
    ctx.events.push({
      t,
      kind: 'tech_start',
      tech: id,
      name: def.name,
      building: def.building,
      siteKey: site.key,
      siteIndex: site.index,
      buildingId: site.buildingId,
      buildingName: site.buildingName,
      trigger: item.trigger || 'auto',
      triggerAge: item.triggerAge,
      triggerAt: gate,
      late_by: gate != null && t > gate ? t - gate : 0,
      cost: { ...cost },
      start: t,
      end: t + def.time,
      label: `开始研究${def.name}（${techCostText(def)}，${def.time} 秒）`
    });
    noteTechDelay(ctx, id, t, gate);
    started = true;
  });
  return started;
}

function completeTechs(ctx, t) {
  let changed = false;
  for (let i = ctx.techTasks.length - 1; i >= 0; i--) {
    const task = ctx.techTasks[i];
    if (task.end > t) continue;
    ctx.techTasks.splice(i, 1);
    ctx.buildingTasks = (ctx.buildingTasks || []).filter(item => item !== task);
    ctx.techs[task.id] = true;
    ctx.techWarned[task.id] = null;
    const def = RESEARCH_TECHS[task.id];
    if (def && def.farmTech && (FARM_CAPACITY[def.farmTech] || 0) > (FARM_CAPACITY[ctx.farmTech] || 0)) {
      ctx.farmTech = def.farmTech;
    }
    ctx.events.push({
      t,
      kind: 'tech_complete',
      tech: task.id,
      name: task.name,
      building: task.building,
      siteKey: task.siteKey,
      siteIndex: task.siteIndex,
      buildingId: task.buildingId,
      buildingName: task.buildingName,
      label: `${task.name}研究完成`
    });
    changed = true;
  }
  if (changed) ctx.rates = ratesFor(ctx.input, ctx.techs, ctx.farmTech);
  return changed;
}

function techStates(ctx, t) {
  const out = {};
  RESEARCH_ORDER.forEach(id => {
    const def = RESEARCH_TECHS[id];
    const plan = techPlanItem(ctx, id);
    const task = (ctx.techTasks || []).find(item => item.id === id);
    const block = techBlockedReason(ctx, id, t);
    let status = 'ready';
    let label = '可开始';
    if (def.deferred) {
      status = 'deferred';
      label = '军事系统后开放';
    } else if (ctx.techs[id]) {
      status = 'done';
      label = '已完成';
    } else if (ctx.techRejected && ctx.techRejected[id]) {
      status = 'rejected';
      label = `已拒绝：${ctx.techRejected[id]}`;
    } else if (task) {
      status = 'researching';
      label = `研究中 ${Math.max(0, task.end - t)} 秒`;
    } else if (!plan) {
      status = 'unplanned';
      label = '未加入计划';
    } else if (block) {
      status = block.reason;
      label = block.label;
    }
    const gate = plan ? techTriggerAt(ctx, plan) : null;
    out[id] = {
      id,
      name: def.name,
      building: def.building,
      age: def.age,
      time: def.time,
      level: def.level || 1,
      deferred: def.deferred || null,
      requires: def.requires || [],
      requiresDone: (def.requires || []).every(req => !!ctx.techs[req]),
      trigger: plan ? (plan.trigger || 'auto') : 'auto',
      triggerAge: plan ? plan.triggerAge : null,
      triggerAt: gate,
      start: plan ? plan.start : 0,
      cost: techCost(def),
      status,
      label,
      remaining: task ? Math.max(0, task.end - t) : 0
    };
  });
  return out;
}

function tcTechCost(def) {
  return techCost(def);
}

function tcTechCostText(def) {
  return ageCostText(tcTechCost(def));
}

function tcTechBlockedReason(ctx, id, t) {
  const def = TC_TECHS[id];
  if (!def) return { reason: 'unknown', label: '未知科技' };
  const item = (ctx.tcTechPlan || []).find(plan => plan.id === id);
  if (!item) return { reason: 'unplanned', label: '未加入 TC 科技计划' };
  if (ctx.tcTechs[id]) return { reason: 'done', label: '已完成' };
  if (ctx.tcTechRejected[id]) return { reason: 'rejected', label: `已拒绝：${ctx.tcTechRejected[id]}` };
  if (item.at > t) return { reason: 'scheduled', label: `计划 ${Math.round(item.at)} 秒开始` };
  if (!ageReachedCtx(ctx, def.age, t)) {
    return { reason: 'age', label: `需要到达${AGE_NAMES[def.age]}时代` };
  }
  const missing = (def.requires || []).find(req => !ctx.tcTechs[req] && !(req === 'wheelbarrow' && ctx.techs.wb));
  if (missing) return { reason: 'requires', label: `需要先研究${TC_TECHS[missing].name}` };
  if (ctx.training || ctx.ageTask || ctx.tcTechTask) return { reason: 'busy', label: '城镇中心正忙' };
  if (!canAffordCost(ctx, tcTechCost(def))) return { reason: 'resource', label: '资源不足' };
  return null;
}

function tryStartTcTech(ctx, t, filter) {
  if (ctx.tcTechTask) return false;
  const next = (ctx.tcTechPlan || [])
    .filter(item => !ctx.tcTechs[item.id] && !ctx.tcTechRejected[item.id])
    .filter(item => !filter || filter(item.id))
    .sort((a, b) => a.at - b.at)[0];
  if (!next || next.at > t) return false;
  const block = tcTechBlockedReason(ctx, next.id, t);
  if (block) {
    // TC 科技不等待：到点仍不满足条件就拒绝，不扣资源，也不占用后续 TC。
    ctx.tcTechRejected[next.id] = block.label;
    ctx.events.push({
      t,
      kind: 'tc_tech_reject',
      tech: next.id,
      at: next.at,
      label: `${TC_TECHS[next.id].name}拒绝：${block.label}`
    });
    return false;
  }
  const def = TC_TECHS[next.id];
  const cost = tcTechCost(def);
  ['food', 'wood', 'gold', 'stone'].forEach(k => { ctx.stock[k] -= cost[k] || 0; });
  const task = {
    id: next.id,
    name: def.name,
    at: next.at,
    start: t,
    end: t + def.time,
    cost: { ...cost }
  };
  ctx.tcTechTask = task;
  ctx.tcTechWarned[next.id] = null;
  ctx.segments.push({
    start: t,
    end: t + def.time,
    kind: 'tcTech',
    tech: next.id,
    color: '#c9a55b'
  });
  ctx.events.push({
    t,
    kind: 'tc_tech_start',
    tech: next.id,
    name: def.name,
    cost: { ...cost },
    at: next.at,
    start: t,
    end: t + def.time,
    late_by: Math.max(0, t - next.at),
    label: `开始研究${def.name}（${tcTechCostText(def)}，${def.time} 秒）`
  });
  return true;
}

function completeTcTech(ctx, t) {
  if (!ctx.tcTechTask || ctx.tcTechTask.end > t) return false;
  const task = ctx.tcTechTask;
  ctx.tcTechTask = null;
  ctx.tcTechs[task.id] = true;
  const def = TC_TECHS[task.id];
  if (def && def.tech) ctx.techs[def.tech] = true;
  ctx.rates = ratesFor(ctx.input, ctx.techs, ctx.farmTech);
  ctx.events.push({
    t,
    kind: 'tc_tech_complete',
    tech: task.id,
    name: task.name,
    label: `${task.name}研究完成`
  });
  return true;
}

function tcTechStates(ctx, t) {
  const out = {};
  TC_TECH_ORDER.forEach(id => {
    const def = TC_TECHS[id];
    const task = ctx.tcTechTask && ctx.tcTechTask.id === id ? ctx.tcTechTask : null;
    const block = tcTechBlockedReason(ctx, id, t);
    let status = 'ready';
    let label = '可开始';
    if (ctx.tcTechs[id]) {
      status = 'done';
      label = '已完成';
    } else if (task) {
      status = 'researching';
      label = `研究中 ${Math.max(0, task.end - t)} 秒`;
    } else if (ctx.tcTechRejected[id]) {
      status = 'rejected';
      label = `已拒绝：${ctx.tcTechRejected[id]}`;
    } else if (block && block.reason !== 'busy') {
      status = block.reason;
      label = block.label;
    } else if (block) {
      status = block.reason;
      label = block.label;
    }
    out[id] = {
      id,
      name: def.name,
      age: def.age,
      time: def.time,
      cost: tcTechCost(def),
      requires: def.requires.slice(),
      status,
      label,
      at: (ctx.tcTechPlan.find(item => item.id === id) || {}).at ?? null,
      remaining: task ? Math.max(0, task.end - t) : 0
    };
  });
  return out;
}

function unitCost(def) {
  const out = { food: 0, wood: 0, gold: 0, stone: 0 };
  Object.keys(def.cost || {}).forEach(k => {
    out[TECH_COST_KEYS[k] || k] = def.cost[k] || 0;
  });
  return out;
}

function unitCostText(def) {
  return ageCostText(unitCost(def));
}

function unitClockText(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function unitPlanItem(ctx, id) {
  return (ctx.militaryPlan || []).find(item => item.id === id) || null;
}

function unitTriggerAt(ctx, item) {
  return planTriggerAt(ctx, item);
}

function unitIsOrder(item) {
  return !!item && item.mode === 'order';
}

function unitQty(item) {
  return Math.max(1, Math.round(Number(item.qty) || 1));
}

function unitEndAt(item) {
  return item && item.end != null ? Number(item.end) : null;
}

function unitProgressOf(ctx, id) {
  return (ctx.unitProgress && ctx.unitProgress[id]) || 0;
}

function unitActiveTasks(ctx, id) {
  return (ctx.unitTasks || []).filter(task => task.planId === id);
}

function unitLatestStart(ctx, item, t) {
  if (unitIsOrder(item) || item.target == null) return null;
  const def = MILITARY_UNITS[item.unit];
  if (!def) return null;
  const remaining = Math.max(0, unitQty(item) - unitProgressOf(ctx, item.id));
  const slots = Math.max(1, techSlots(ctx, def.building, t));
  const trainTime = unitTrainSeconds(def, ctx.input, ctx.techs);
  return Math.max(0, item.target - Math.ceil(remaining / slots) * trainTime);
}

function unitEstimateEnd(ctx, item, t) {
  const def = MILITARY_UNITS[item.unit];
  if (!def) return t;
  if (unitIsOrder(item)) {
    const active = unitActiveTasks(ctx, item.id);
    return active.length ? Math.max(...active.map(task => task.end)) : t;
  }
  const qty = unitQty(item);
  const progress = unitProgressOf(ctx, item.id);
  const active = unitActiveTasks(ctx, item.id);
  const slots = Math.max(1, techSlots(ctx, def.building, t));
  const remaining = Math.max(0, qty - progress - active.length);
  const latest = unitLatestStart(ctx, item, t);
  const startAt = item.target != null ? Math.max(t, latest == null ? t : latest) : t;
  const activeEnd = active.length ? Math.max(...active.map(task => task.end)) : startAt;
  const base = Math.max(startAt, activeEnd);
  const trainTime = unitTrainSeconds(def, ctx.input, ctx.techs);
  return base + Math.ceil(remaining / slots) * trainTime;
}

// 订单不得让目标批次错过最晚开始：如果一项订单会跨过目标的最晚开始，
// 或目标已到达最晚开始而尚未完成，订单本 tick 让位。
function orderTargetReservation(ctx, building, t, duration) {
  for (const plan of (ctx.militaryPlan || [])) {
    if (unitIsOrder(plan) || plan.target == null) continue;
    if (ctx.unitDone.has(plan.id) || ctx.unitRejected[plan.id]) continue;
    const def = MILITARY_UNITS[plan.unit];
    if (!def || (def.building || 'barracks') !== building) continue;
    const latest = unitLatestStart(ctx, plan, t);
    if (latest == null) continue;
    if (t >= latest || t + duration > latest) {
      return { planId: plan.id, target: plan.target, latest };
    }
  }
  return null;
}

function unitUpgradeMissing(ctx, def) {
  if (!def.requiresTech) return null;
  if (ctx.techs && ctx.techs[def.requiresTech]) return null;
  const tech = RESEARCH_TECHS[def.requiresTech];
  return `需先研究${tech ? tech.name : def.requiresTech}`;
}

function unitBlockedReason(ctx, item, t, opts = {}) {
  const def = MILITARY_UNITS[item.unit];
  if (!def) return { reason: 'unknown', label: '未知单位' };
  const isOrder = unitIsOrder(item);
  if (ctx.unitDone.has(item.id)) return { reason: 'done', label: '已完成' };
  if (ctx.unitRejected[item.id]) return { reason: 'rejected', label: `已拒绝：${ctx.unitRejected[item.id]}` };

  const active = unitActiveTasks(ctx, item.id);
  const progress = unitProgressOf(ctx, item.id);
  const qty = unitQty(item);
  const targetMode = !isOrder && item.target != null;

  if (isOrder) {
    if (item.end != null && t >= item.end) return { reason: 'ended', label: '订单已截止' };
    if (item.start != null && t < item.start) {
      return { reason: 'trigger', label: `等待开始 ${unitClockText(item.start)}` };
    }
  }
  if (isOrder ? (!opts.skipActive && active.length) : (!targetMode && active.length)) {
    return { reason: 'training', label: '训练中' };
  }
  if (!isOrder && progress + active.length >= qty) return { reason: 'training', label: '训练中' };
  if (def.age && !ageReachedCtx(ctx, def.age, t)) return { reason: 'age', label: `需${AGE_NAMES[def.age] || def.age}时代` };
  const missingTech = unitUpgradeMissing(ctx, def);
  if (missingTech) return { reason: 'upgrade', label: missingTech };
  const bld = def.building || 'barracks';
  const bname = TECH_BUILDING_NAMES[bld] || bld;
  if (techSlots(ctx, bld, t) <= 0) return { reason: 'building', label: `需要${bname}` };
  if (!freeBuildingSites(ctx, bld, t).length) return { reason: 'busy', label: `${bname}正在训练或研究` };

  if (isOrder) {
    const reserve = orderTargetReservation(ctx, bld, t, unitTrainSeconds(def, ctx.input, ctx.techs));
    if (reserve) {
      return { reason: 'target_priority', label: `目标批次优先：${unitClockText(reserve.target)} 完成，最晚 ${unitClockText(reserve.latest)} 开始` };
    }
  } else if (targetMode) {
    const latest = unitLatestStart(ctx, item, t);
    if (latest != null && t < latest) {
      return { reason: 'wait_target', label: `目标 ${unitClockText(item.target)} · 最晚 ${unitClockText(latest)} 开始` };
    }
  } else {
    const gate = unitTriggerAt(ctx, item);
    if (item.trigger === 'time' && gate != null && t > gate) {
      return { reason: 'rejected', label: `已超过指定时刻 ${Math.round(gate)} 秒` };
    }
    if (item.trigger !== 'auto' && (gate == null || t < gate)) {
      return { reason: 'trigger', label: `等待${triggerLabel(item)}` };
    }
  }

  if (totalPop(ctx) + 1 > ctx.houseCap) return { reason: 'pop', label: '人口已满' };
  if (!canAffordCost(ctx, unitCost(def))) return { reason: 'resource', label: '等待资源' };
  return null;
}

function rejectUnitPlan(ctx, item, t, reason) {
  if (ctx.unitRejected[item.id]) return;
  ctx.unitRejected[item.id] = reason;
  ctx.events.push({
    t,
    kind: 'unit_reject',
    planId: item.id,
    unit: item.unit,
    label: `${MILITARY_UNITS[item.unit].name}计划被拒绝：${reason}`
  });
}

function startUnitTask(ctx, item, def, t, site) {
  if (totalPop(ctx) + 1 > ctx.houseCap) return false;
  const cost = unitCost(def);
  if (!canAffordCost(ctx, cost)) return false;
  ['food', 'wood', 'gold', 'stone'].forEach(k => { ctx.stock[k] -= cost[k] || 0; });
  const trainTime = unitTrainSeconds(def, ctx.input, ctx.techs);
  const bld = def.building || 'barracks';
  const bname = TECH_BUILDING_NAMES[bld] || bld;
  const task = {
    kind: 'unit',
    mode: unitIsOrder(item) ? 'order' : 'target',
    planId: item.id,
    unit: item.unit,
    id: item.unit,
    name: def.name,
    building: bld,
    siteKey: site.key,
    siteIndex: site.index,
    buildingId: site.buildingId,
    buildingName: site.buildingName,
    start: t,
    end: t + trainTime,
    cost: { ...cost }
  };
  ctx.unitTasks.push(task);
  ctx.buildingTasks.push(task);
  ctx.segments.push({
    start: t,
    end: t + trainTime,
    kind: 'unit',
    unit: item.unit,
    planId: item.id,
    building: bld,
    color: '#c78b6b'
  });
  ctx.events.push({
    t,
    kind: 'unit_start',
    mode: unitIsOrder(item) ? 'order' : 'target',
    planId: item.id,
    unit: item.unit,
    name: def.name,
    building: bld,
    siteKey: site.key,
    buildingId: site.buildingId,
    buildingName: site.buildingName,
    orderStart: unitIsOrder(item) ? item.start : null,
    orderEnd: unitIsOrder(item) ? item.end : null,
    trigger: item.trigger || 'auto',
    triggerAge: item.triggerAge,
    triggerAt: unitTriggerAt(ctx, item),
    target: unitIsOrder(item) ? null : item.target,
    qty: unitIsOrder(item) ? null : unitQty(item),
    late_by: unitTriggerAt(ctx, item) != null && t > unitTriggerAt(ctx, item)
      ? t - unitTriggerAt(ctx, item)
      : 0,
    cost: { ...cost },
    start: t,
    end: t + trainTime,
    label: `开始训练${def.name}（${bname}，${unitCostText(def)}，${trainTime} 秒）`
  });
  return true;
}

function tryStartUnits(ctx, t) {
  const plan = ctx.militaryPlan || [];
  if (!plan.length) return false;
  let started = false;

  // 先处理固定数量的目标批次/旧式单批，订单只能使用它们之后的空闲 site。
  plan.forEach(item => {
    if (unitIsOrder(item)) return;
    const def = MILITARY_UNITS[item.unit];
    if (!def || ctx.unitDone.has(item.id) || ctx.unitRejected[item.id]) return;
    const active = unitActiveTasks(ctx, item.id);
    const progress = unitProgressOf(ctx, item.id);
    const qty = unitQty(item);
    if (progress + active.length >= qty) return;

    if (item.target != null) {
      if (def.age && !ageReachedCtx(ctx, def.age, t)) return;
      if (unitUpgradeMissing(ctx, def)) return;
      const latest = unitLatestStart(ctx, item, t);
      if (latest != null && t < latest) return;
      const free = freeBuildingSites(ctx, def.building || 'barracks', t);
      if (!free.length) return;
      const want = Math.min(free.length, qty - progress - active.length);
      for (let i = 0; i < want; i++) {
        if (startUnitTask(ctx, item, def, t, free[i])) started = true;
        else break;
      }
      return;
    }

    if (active.length) return;
    const gate = unitTriggerAt(ctx, item);
    const isTime = item.trigger === 'time';
    if (isTime) {
      if (gate != null && t > gate) {
        rejectUnitPlan(ctx, item, t, `已超过指定时刻 ${Math.round(gate)} 秒`);
        return;
      }
      if (gate != null && t < gate) return;
    } else if (item.trigger !== 'auto' && (gate == null || t < gate)) {
      return;
    }
    const block = unitBlockedReason(ctx, item, t);
    if (block) {
      if (isTime && gate != null && t === gate) rejectUnitPlan(ctx, item, t, block.label);
      return;
    }
    const site = freeBuildingSites(ctx, def.building || 'barracks', t)[0];
    if (!site) {
      if (isTime && gate != null && t === gate) rejectUnitPlan(ctx, item, t, `${TECH_BUILDING_NAMES[def.building] || def.building}正在训练或研究`);
      return;
    }
    if (startUnitTask(ctx, item, def, t, site)) started = true;
  });

  // 订单在目标批次之后处理：每项每 tick 最多开一个新单位，条件不满足就等待。
  plan.forEach(item => {
    if (!unitIsOrder(item)) return;
    const def = MILITARY_UNITS[item.unit];
    if (!def || ctx.unitDone.has(item.id) || ctx.unitRejected[item.id]) return;
    if (item.start != null && t < item.start) return;
    if (item.end != null && t >= item.end) return;
    const block = unitBlockedReason(ctx, item, t, { skipActive: true });
    if (block) return;
    const site = freeBuildingSites(ctx, def.building || 'barracks', t)[0];
    if (!site) return;
    if (startUnitTask(ctx, item, def, t, site)) started = true;
  });
  return started;
}

function completeUnits(ctx, t) {
  let changed = false;
  for (let i = ctx.unitTasks.length - 1; i >= 0; i--) {
    const task = ctx.unitTasks[i];
    if (task.end > t) continue;
    ctx.unitTasks.splice(i, 1);
    ctx.buildingTasks = (ctx.buildingTasks || []).filter(item => item !== task);
    const def = MILITARY_UNITS[task.unit];
    ctx.units[task.unit] = (ctx.units[task.unit] || 0) + 1;
    ctx.militaryPop += def ? def.pop : 1;
    const progress = unitProgressOf(ctx, task.planId) + 1;
    ctx.unitProgress[task.planId] = progress;
    const item = unitPlanItem(ctx, task.planId);
    if (!item || (!unitIsOrder(item) && progress >= unitQty(item))) ctx.unitDone.add(task.planId);
    ctx.events.push({
      t,
      kind: 'unit_complete',
      mode: task.mode || 'target',
      planId: task.planId,
      unit: task.unit,
      name: task.name,
      siteKey: task.siteKey,
      label: `${task.name}训练完成`
    });
    changed = true;
  }
  return changed;
}

function unitStates(ctx, t) {
  return (ctx.militaryPlan || []).map(item => {
    const def = MILITARY_UNITS[item.unit];
    const isOrder = unitIsOrder(item);
    const qty = isOrder ? null : unitQty(item);
    const progress = unitProgressOf(ctx, item.id);
    const active = unitActiveTasks(ctx, item.id);
    const target = isOrder ? null : (item.target == null ? null : item.target);
    const latest = unitLatestStart(ctx, item, t);
    const estimated = unitEstimateEnd(ctx, item, t);
    const block = unitBlockedReason(ctx, item, t);
    let status = 'ready';
    let label = isOrder ? '订单就绪，等待空闲 site' : '可开始';

    if (!def) {
      status = 'unknown';
      label = '未知单位';
    } else if (ctx.unitDone.has(item.id)) {
      status = 'done';
      label = `已完成 ${progress}/${qty}`;
    } else if (ctx.unitRejected[item.id]) {
      status = 'rejected';
      label = `已拒绝：${ctx.unitRejected[item.id]}`;
    } else if (active.length) {
      status = 'training';
      label = isOrder
        ? `训练中 · 已完成 ${progress} · 队列 ${active.length} · 预计 ${unitClockText(estimated)}`
        : `训练中 ${progress + active.length}/${qty} · 预计 ${unitClockText(estimated)}`;
    } else if (target != null && latest != null && t < latest) {
      status = 'wait_target';
      label = `目标 ${unitClockText(target)} · 最晚 ${unitClockText(latest)} 开始`;
    } else if (block) {
      status = block.reason;
      label = block.label;
    }

    if (!isOrder && target != null && status !== 'done' && status !== 'rejected' && status !== 'wait_target'
        && status !== 'age' && status !== 'building' && status !== 'upgrade' && estimated > target) {
      status = 'late';
      label = `无法按时 · 预计 ${unitClockText(estimated)}`;
    }

    return {
      planId: item.id,
      mode: isOrder ? 'order' : 'target',
      unit: item.unit,
      name: def ? def.name : item.unit,
      building: def ? def.building : 'barracks',
      age: def ? def.age : 'dark',
      time: def ? unitTrainSeconds(def, ctx.input, ctx.techs) : 0,
      baseTime: def ? def.time : 0,
      pop: def ? def.pop : 1,
      cost: def ? unitCost(def) : { food: 0, wood: 0, gold: 0, stone: 0 },
      qty,
      produced: progress,
      active: active.length,
      remaining: isOrder ? null : Math.max(0, qty - progress - active.length),
      target,
      start: isOrder ? item.start : null,
      end: isOrder ? (item.end == null ? null : item.end) : null,
      latestStart: latest,
      estimatedEnd: estimated,
      trigger: item.trigger || 'auto',
      triggerAge: item.triggerAge,
      triggerAt: unitTriggerAt(ctx, item),
      status,
      label
    };
  });
}

function tryStartTraining(ctx, t) {
  const input = ctx.input;
  if (!input.autoTrain || ctx.training || ctx.ageTask || ctx.tcTechTask) return false;
  if (input.stopTrainingAt != null && t >= input.stopTrainingAt) return false;

  const manual = (input.manualBirths || [])
    .find(m => m.time - VILL_TIME === t && !ctx.manualDone.has(m));
  if (manual) {
    if (totalPop(ctx) + 1 > ctx.houseCap) return false;
    if (ctx.stock.food + 1e-9 < VILL_COST) return false;
    const inherited = !!manual.inherit;
    const wanted = inherited
      ? (ctx.lastBirthPool || input.birthPool)
      : (isActivePool(input, manual.target) ? manual.target : input.birthPool);
    ctx.stock.food -= VILL_COST;
    ctx.trainCount += 1;
    ctx.manualDone.add(manual);
    ctx.lastBirthPool = wanted;
    ctx.training = {
      start: t,
      end: t + VILL_TIME,
      targetPool: wanted,
      ordinal: ctx.trainCount,
      explicit: !inherited,
      manual: true,
      index: ctx.trainCount
    };
    ctx.segments.push({
      start: t,
      end: t + VILL_TIME,
      targetPool: wanted,
      ordinal: ctx.trainCount,
      explicit: !inherited,
      color: (poolDef(input, wanted) || POOL_DEFS.farm).color,
      kind: 'train'
    });
    return true;
  }

  if (ageReservation(ctx, t)) return false;
  if (tcTechReservation(ctx, t)) return false;
  if (t < (input.trainingHoldUntil || 0)) return false;
  if (totalPop(ctx) >= input.stopAtPop) return false;
  if (totalPop(ctx) + 1 > ctx.houseCap) return false;
  if (ctx.stock.food + 1e-9 < VILL_COST) return false;

  ctx.stock.food -= VILL_COST;
  ctx.trainCount += 1;
  const ordinal = ctx.trainCount;
  const explicit = Object.prototype.hasOwnProperty.call(input.birthTargets, ordinal);
  const wanted = explicit ? input.birthTargets[ordinal] : (ctx.lastBirthPool || input.birthPool);
  const targetPool = isActivePool(input, wanted) ? wanted : input.birthPool;
  ctx.lastBirthPool = targetPool;
  ctx.training = {
    start: t,
    end: t + VILL_TIME,
    targetPool,
    ordinal,
    explicit,
    index: ctx.trainCount
  };
  ctx.segments.push({
    start: t,
    end: t + VILL_TIME,
    targetPool,
    ordinal,
    explicit,
    color: (poolDef(input, targetPool) || POOL_DEFS.farm).color,
    kind: 'train'
  });
  return true;
}

function completeTraining(ctx, t) {
  if (!ctx.training) return false;
  const stopAt = ctx.input.stopTrainingAt;
  if (stopAt != null && t >= stopAt && ctx.training.end > stopAt) {
    const tr = ctx.training;
    ctx.training = null;
    ctx.stock.food += VILL_COST;
    const seg = ctx.segments.find(s => s.start === tr.start && s.ordinal === tr.ordinal);
    if (seg) seg.end = Math.min(seg.end, stopAt);
    ctx.events.push({
      t: stopAt,
      kind: 'stop_train',
      label: '停止训练村民（退还 50 食物）'
    });
    return false;
  }
  if (ctx.training.end > t) return false;
  const tr = ctx.training;
  ctx.training = null;
  ctx.pop += 1;
  const dist = distribute(ctx, tr.targetPool, 1, t, 'birth');
  const actual = dist.first || tr.targetPool;
  ctx.lastBirthPool = actual;
  ctx.births.push({
    t,
    n: ctx.pop,
    ordinal: tr.ordinal,
    pool: actual,
    targetPool: tr.targetPool,
    explicit: !!tr.explicit,
    redirected: !!dist.redirected
  });
  const def = poolDef(ctx.input, tr.targetPool) || POOL_DEFS.farm;
  const actualDef = poolDef(ctx.input, actual) || def;
  ctx.events.push({
    t,
    kind: 'birth',
    pop: ctx.pop,
    pool: tr.targetPool,
    actualPool: actual,
    label: `第 ${ctx.pop} 人口出生（${def.name}${actual !== tr.targetPool ? ` → ${actualDef.name}` : ''}）`
  });
  return true;
}

function tryStartHouse(ctx, t) {
  const input = ctx.input;
  if (!input.autoHouse || ctx.houseTask) return false;
  const projected = totalPop(ctx) + (ctx.training ? 1 : 0);
  if (projected < ctx.houseCap) return false;
  if (ctx.stock.wood + 1e-9 < HOUSE_COST) return false;

  ctx.stock.wood -= HOUSE_COST;
  ctx.houseTask = { start: t, end: t + HOUSE_TIME };
  ctx.events.push({ t, kind: 'house_start', label: '开始建造房屋（25W）' });
  return true;
}

function tryAutoHouseResource(ctx, t) {
  const input = ctx.input;
  if (!input.autoHouseResource || ctx.houseTask) return false;
  const projected = totalPop(ctx) + (ctx.training ? 1 : 0);
  if (projected < ctx.houseCap) return false;
  if (ctx.stock.wood + 1e-9 < HOUSE_COST) return false;
  ctx.stock.wood -= HOUSE_COST;
  ctx.houseCap += 5;
  ctx.events.push({
    t,
    kind: 'house_resource',
    label: `自动补房（${HOUSE_COST}W），人口上限 ${ctx.houseCap}`
  });
  return true;
}

function completeHouse(ctx, t) {
  if (!ctx.houseTask || ctx.houseTask.end > t) return false;
  ctx.houseTask = null;
  ctx.houseCap += 5;
  ctx.events.push({ t, kind: 'house_done', label: `房屋完成，人口上限 ${ctx.houseCap}` });
  return true;
}

function applyMoves(ctx, t) {
  const due = ctx.input.moves.filter(m => m.t === t);
  due.forEach(m => {
    const available = ctx.pools[m.from];
    if (available <= 0) {
      ctx.events.push({
        t,
        kind: 'warning',
        warningKind: 'move_empty',
        label: `抽调失败：${(poolDef(ctx.input, m.from) || { name: m.from }).name}池无人`
      });
      return;
    }
    const actual = Math.min(m.count, available);
    if (m.to === 'farm' && !farmCanAccept(ctx, actual, t)) {
      ctx.pools[m.from] -= actual;
      if (ctx.idlePools[m.from]) {
        ctx.idlePools[m.from] = Math.max(0, ctx.idlePools[m.from] - actual);
      }
      ctx.pools.build = (ctx.pools.build || 0) + actual;
      warnFarmWood(ctx, t, `木材不足，${actual} 名村民进入建筑池等待开田`);
      ctx.events.push({
        t,
        kind: 'move',
        from: m.from,
        to: 'build',
        count: actual,
        label: `${(poolDef(ctx.input, m.from) || { name: m.from }).name} → 建筑池：${actual} 人（木材不足，无法开田）`
      });
      return;
    }
    ctx.pools[m.from] -= actual;
    if (ctx.idlePools[m.from]) {
      ctx.idlePools[m.from] = Math.max(0, ctx.idlePools[m.from] - actual);
    }
    distribute(ctx, m.to, actual, t, 'move');
    ctx.events.push({
      t,
      kind: 'move',
      from: m.from,
      to: m.to,
      count: actual,
      label: `${(poolDef(ctx.input, m.from) || { name: m.from }).name} → ${(poolDef(ctx.input, m.to) || { name: m.to }).name}：${actual} 人`
    });
    if (actual < m.count) {
      ctx.events.push({
        t,
        kind: 'warning',
        warningKind: 'move_short',
        label: `抽调不足：${(poolDef(ctx.input, m.from) || { name: m.from }).name}只剩 ${actual} 人`
      });
    }
  });
}

function tcState(ctx) {
  if (ctx.ageTask) {
    return {
      status: 'age',
      label: `升级${AGE_NAMES[ctx.ageTask.age]}时代`,
      age: ctx.ageTask.age,
      remaining: Math.max(0, ctx.ageTask.end)
    };
  }
  if (ctx.tcTechTask) {
    return {
      status: 'tcTech',
      label: `研究${ctx.tcTechTask.name}`,
      tech: ctx.tcTechTask.id,
      remaining: Math.max(0, ctx.tcTechTask.end)
    };
  }
  if (ctx.training) {
    return {
      status: 'train',
      label: '训练村民',
      targetPool: ctx.training.targetPool,
      remaining: Math.max(0, ctx.training.end)
    };
  }
  const input = ctx.input;
  if (!input.autoTrain) return { status: 'manual', label: '手动（未开启自动出农）' };
  if (totalPop(ctx) >= input.stopAtPop) return { status: 'planned', label: `已到目标人口 ${input.stopAtPop}` };
  if (totalPop(ctx) + 1 > ctx.houseCap) {
    if (ctx.houseTask) return { status: 'pop_wait_house', label: '等待房屋完成' };
    if (!input.autoHouse) return { status: 'pop_manual', label: '人口已满（未开自动建房）' };
    if (ctx.stock.wood + 1e-9 < HOUSE_COST) return { status: 'wood_house', label: '木材不足，无法建房' };
    return { status: 'pop_other', label: '人口已满' };
  }
  if (ctx.stock.food + 1e-9 < VILL_COST) return { status: 'food', label: '食物不足' };
  return { status: 'idle', label: '空闲' };
}

function makeFrame(ctx, t) {
  const nextAge = NEXT_AGE[ctx.age];
  const agePrereq = nextAge ? agePrereqStatus(ctx, nextAge, t) : null;
  return {
    t,
    stock: { ...ctx.stock },
    pop: totalPop(ctx),
    villagerPop: ctx.pop,
    militaryPop: ctx.militaryPop,
    houseCap: ctx.houseCap,
    pools: { ...ctx.pools },
    remaining: { ...ctx.remaining },
    idlePools: { ...ctx.idlePools },
    idle: Object.values(ctx.idlePools).reduce((a, b) => a + b, 0) + (ctx.pools.idle || 0),
    tc: tcState(ctx),
    age: ctx.age,
    ageTask: ctx.ageTask ? { ...ctx.ageTask, cost: { ...ctx.ageTask.cost } } : null,
    agePrereq,
    agePrereqMet: agePrereq ? agePrereq.met : true,
    techs: { ...ctx.techs },
    farmTech: ctx.farmTech,
    techTasks: (ctx.techTasks || []).map(task => ({
      ...task,
      cost: { ...task.cost },
      remaining: Math.max(0, task.end - t)
    })),
    buildingTasks: (ctx.buildingTasks || []).map(task => ({
      ...task,
      cost: { ...task.cost },
      remaining: Math.max(0, task.end - t)
    })),
    techStates: techStates(ctx, t),
    techBuildings: techBuildingCounts(ctx, t),
    militaryPlan: ctx.militaryPlan.map(item => ({ ...item })),
    unitTasks: (ctx.unitTasks || []).map(task => ({
      ...task,
      cost: { ...task.cost },
      remaining: Math.max(0, task.end - t)
    })),
    units: { ...ctx.units },
    unitStates: unitStates(ctx, t),
    tcTechs: { ...ctx.tcTechs },
    tcTechTask: ctx.tcTechTask ? {
      ...ctx.tcTechTask,
      cost: { ...ctx.tcTechTask.cost },
      remaining: Math.max(0, ctx.tcTechTask.end - t)
    } : null,
    tcTechStates: tcTechStates(ctx, t),
    training: ctx.training ? { ...ctx.training } : null,
    houseTask: ctx.houseTask ? { ...ctx.houseTask } : null,
    farms: ctx.farmPlots.map(p => ({
      id: p.id,
      remaining: p.remaining,
      readyAt: p.readyAt,
      startedAt: p.startedAt,
      assigned: p.assigned,
      active: p.remaining > 1e-9,
      ready: p.readyAt <= t
    })),
    farmCount: ctx.farmPlots.filter(p => p.remaining > 1e-9 || p.readyAt > t).length,
    farmFood: ctx.farmPlots.reduce((sum, p) => sum + Math.max(0, p.remaining), 0),
    farmSeeding: ctx.farmPlots.filter(p => p.readyAt > t).length,
    builds: Object.fromEntries(Object.entries(ctx.builds).map(([id, b]) => [id, {
      status: b.done ? 'done' : b.rejected ? 'rejected' : b.blocked ? 'blocked' : b.started ? 'building' : 'idle',
      rejected: !!b.rejected,
      rejectedReason: b.rejectedReason || '',
      waitingTrigger: !!b.waitingTrigger,
      progress: Math.round(b.progress * 1000) / 1000,
      builders: ctx.pools[b.pool] || 0,
      name: b.def.name,
      originPool: b.originPool || b.def.from,
      auto: !!b.def.auto,
      tcLocked: !!b.def.tcLocked,
      qty: b.qty,
      sites: b.sites.map(s => ({ ...s })),
      from: b.def.from,
      sitesDone: b.sites.filter(s => s.done).length,
      sitesStarted: b.sites.filter(s => s.started).length,
      startedAt: b.startedAt,
      doneAt: b.doneAt,
      blockedReason: b.blockedReason || '',
      age: b.def.age,
      trigger: b.def.trigger,
      triggerAge: b.def.triggerAge || b.def.age,
      triggerAt: buildTriggerAt(ctx, b.def),
      returnTarget: b.def.returnTarget,
      count: b.def.count
    }])),
    farmStalled: !!ctx.farmStalled
  };
}

function buildWarnings(result) {
  const groups = [];
  const frames = result.frames;
  const warningMap = {
    food: {
      kind: 'food_short',
      title: '食物不足，TC 空转',
      detail: sec => `累计 ${sec} 秒没有启动下一个村民，约少 ${(sec / VILL_TIME).toFixed(1)} 个村民`
    },
    pop_wait_house: {
      kind: 'pop_blocked',
      title: '人口已满，等待房屋',
      detail: sec => `房屋建造期间 TC 等待 ${sec} 秒`
    },
    pop_manual: {
      kind: 'pop_blocked',
      title: '人口已满，自动建房关闭',
      detail: sec => `人口上限卡住 ${sec} 秒；开启自动建房可避免`
    },
    wood_house: {
      kind: 'wood_short_for_house',
      title: '木材不足，无法建房',
      detail: sec => `因木材不足累计卡人口 ${sec} 秒`
    },
    pop_other: {
      kind: 'pop_blocked',
      title: '人口已满',
      detail: sec => `累计卡人口 ${sec} 秒`
    }
  };

  let current = null;
  const flush = end => {
    if (!current) return;
    const meta = warningMap[current.reason];
    const duration = end - current.start;
    if (meta && duration > 0) {
      groups.push({
        t: current.start,
        end,
        duration,
        kind: meta.kind,
        title: meta.title,
        detail: meta.detail(duration)
      });
    }
    current = null;
  };

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const reason = frame.tc.status;
    if (warningMap[reason]) {
      if (!current || current.reason !== reason) {
        flush(frame.t);
        current = { reason, start: frame.t };
      }
    } else {
      flush(frame.t);
    }
  }
  flush(result.horizon);

  // 农田补种木材不足：按帧标记聚合
  let farmStart = null;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (f.farmStalled && farmStart == null) farmStart = f.t;
    if (!f.farmStalled && farmStart != null) {
      groups.push({
        t: farmStart,
        end: f.t,
        duration: f.t - farmStart,
        kind: 'farm_wood_short',
        title: '农田补种木材不足',
        detail: `农田产出被木材限制 ${f.t - farmStart} 秒`
      });
      farmStart = null;
    }
  }
  if (farmStart != null) {
    groups.push({
      t: farmStart,
      end: result.horizon,
      duration: result.horizon - farmStart,
      kind: 'farm_wood_short',
      title: '农田补种木材不足',
      detail: `农田产出被木材限制 ${result.horizon - farmStart} 秒`
    });
  }

  const farmWarned = new Set(groups.filter(g => g.kind === 'farm_wood_short').map(g => g.t));
  (result.events || []).forEach(ev => {
    if (ev.kind === 'warning' && ev.warningKind === 'farm_wood_short' && !farmWarned.has(ev.t)) {
      farmWarned.add(ev.t);
      groups.push({
        t: ev.t,
        end: ev.t,
        duration: 0,
        kind: 'farm_wood_short',
        title: '农田木材不足',
        detail: ev.label || '木材不足，无法开田/复耕'
      });
    }
  });

  return groups;
}

function buildTcBands(frames, horizon) {
  const forced = ['food', 'wood_house', 'pop_wait_house', 'pop_manual', 'pop_other'];
  const stopped = ['planned', 'manual', 'idle'];
  const bands = [];
  let current = null;

  const flush = end => {
    if (!current) return;
    current.end = Math.min(horizon, end);
    current.duration = Math.max(0, current.end - current.start);
    if (current.duration > 0) bands.push(current);
    current = null;
  };

  frames.forEach((frame, i) => {
    const start = frame.t;
    const end = i + 1 < frames.length ? frames[i + 1].t : horizon;
    if (end <= start) return;
    const status = frame.tc.status;
    const targetPool = frame.training ? frame.training.targetPool : null;
    const explicit = !!(frame.training && frame.training.explicit);
    const key = `${status}|${targetPool || ''}|${explicit ? 1 : 0}`;
    if (!current || current.key !== key) {
      flush(start);
      current = {
        key,
        start,
        status,
        targetPool,
        explicit,
        label: frame.tc.label || status,
        kind: status === 'train' ? 'train' : status === 'age' ? 'age' : status === 'tcTech' ? 'tcTech' : forced.includes(status) ? 'forced' : stopped.includes(status) ? 'stopped' : 'stopped'
      };
    }
  });
  flush(horizon);
  return bands;
}

function simulateTimeline(inputPatch = {}) {
  const input = createTimeline(inputPatch);
  const ctx = makeContext(input);
  const horizon = input.horizonMinutes * 60;

  // 初始 3 村进入起始池；t=0 的抽调先结算。
  distribute(ctx, input.startPool, input.startVillagers, 0, 'start');
  applyMoves(ctx, 0);
  updateFarms(ctx, 0);
  // 已到点的 TC/建筑计划先占位；剩余资源按 村民 > 经济科技 > 出兵 > 其它科技。
  // 军事建筑不会自动补建；缺建筑时由目标门禁拒绝。
  tryStartAge(ctx, 0);
  tryStartBuilds(ctx, 0);
  tryStartTcTech(ctx, 0);
  tryStartTraining(ctx, 0);
  tryStartTechs(ctx, 0, isEconomicTech);
  tryStartUnits(ctx, 0);
  tryStartTechs(ctx, 0, id => !isEconomicTech(id));
  tryStartHouse(ctx, 0);
  tryAutoHouseResource(ctx, 0);

  ctx.frames.push(makeFrame(ctx, 0));

  for (let t = 0; t < horizon; t++) {
    produce(ctx, t);
    const next = t + 1;
    advanceBuilds(ctx, next);
    completeHouse(ctx, next);
    completeTraining(ctx, next);
    completeAge(ctx, next);
    completeTcTech(ctx, next);
    completeTechs(ctx, next);
    completeUnits(ctx, next);
    applyMoves(ctx, next);
    updateFarms(ctx, next);
    tryStartAge(ctx, next);
    tryStartBuilds(ctx, next);
    tryStartTcTech(ctx, next);
    tryStartTraining(ctx, next);
    tryStartTechs(ctx, next, isEconomicTech);
    tryStartUnits(ctx, next);
    tryStartTechs(ctx, next, id => !isEconomicTech(id));
    tryStartHouse(ctx, next);
    tryAutoHouseResource(ctx, next);
    ctx.frames.push(makeFrame(ctx, next));
  }

  // 训练段的收尾：最后一个训练可能跨过 horizon。
  ctx.segments.forEach(seg => { seg.end = Math.min(seg.end, horizon); });
  if (ctx.training && ctx.training.end > horizon) {
    ctx.training.end = horizon;
  }
  if (ctx.ageTask && ctx.ageTask.end > horizon) {
    ctx.ageTask.end = horizon;
  }
  if (ctx.tcTechTask && ctx.tcTechTask.end > horizon) {
    ctx.tcTechTask.end = horizon;
  }
  ctx.techTasks.forEach(task => {
    if (task.end > horizon) task.end = horizon;
  });
  ctx.unitTasks.forEach(task => {
    if (task.end > horizon) task.end = horizon;
  });

  const endFrame = ctx.frames[ctx.frames.length - 1];
  const ledger = {
    train: 0,
    age: 0,
    tcTech: 0,
    food: 0,
    pop: 0,
    wood: 0,
    planned: 0,
    manual: 0,
    idle: 0
  };
  ctx.frames.slice(0, -1).forEach(f => {
    const s = f.tc.status;
    if (s === 'train') ledger.train++;
    else if (s === 'age') ledger.age++;
    else if (s === 'tcTech') ledger.tcTech++;
    else if (s === 'food') ledger.food++;
    else if (s === 'planned') ledger.planned++;
    else if (s === 'manual') ledger.manual++;
    else if (s === 'wood_house' || s === 'pop_wait_house' || s === 'pop_manual' || s === 'pop_other') ledger.pop++;
    else ledger.idle++;
  });

  const techResearchSeconds = ctx.frames.slice(0, -1)
    .reduce((sum, frame) => sum + (frame.techTasks || []).length, 0);
  const tcTechResearchSeconds = ctx.frames.slice(0, -1)
    .reduce((sum, frame) => sum + (frame.tcTechTask ? 1 : 0), 0);
  const result = {
    input,
    horizon,
    rates: ctx.rates,
    techs: { ...ctx.techs },
    farmTech: ctx.farmTech,
    tcTechPlan: ctx.tcTechPlan.map(item => ({ ...item })),
    tcTechs: { ...ctx.tcTechs },
    tcTechTask: ctx.tcTechTask ? { ...ctx.tcTechTask, cost: { ...ctx.tcTechTask.cost } } : null,
    tcTechStates: tcTechStates(ctx, horizon),
    tcTechResearchSeconds,
    techTasks: ctx.techTasks.map(task => ({ ...task, cost: { ...task.cost } })),
    militaryPlan: ctx.militaryPlan.map(item => ({ ...item })),
    units: { ...ctx.units },
    militaryPop: ctx.militaryPop,
    unitTasks: ctx.unitTasks.map(task => ({ ...task, cost: { ...task.cost } })),
    unitStates: unitStates(ctx, horizon),
    buildingTasks: ctx.buildingTasks.map(task => ({ ...task, cost: { ...task.cost } })),
    techStates: techStates(ctx, horizon),
    techBuildings: techBuildingCounts(ctx, horizon),
    techResearchSeconds,
    frames: ctx.frames,
    segments: ctx.segments,
    events: ctx.events.slice(),
    births: ctx.births.slice(),
    depletions: ctx.depletions.slice(),
    ledger,
    tcBands: buildTcBands(ctx.frames, horizon),
    builds: ctx.builds,
    completedBuilds: { ...ctx.completedBuilds },
    tcUtilization: horizon > 0 ? (ledger.train / horizon) * 100 : 0,
    tcAgeUtilization: horizon > 0 ? (ledger.age / horizon) * 100 : 0,
    tcTechUtilization: horizon > 0 ? (ledger.tcTech / horizon) * 100 : 0,
    tcActiveUtilization: horizon > 0 ? ((ledger.train + ledger.age + ledger.tcTech) / horizon) * 100 : 0,
    age: endFrame.age,
    end: endFrame,
    maxPop: Math.max(...ctx.frames.map(f => f.pop)),
    villagerCount: ctx.pop,
    militaryPop: ctx.militaryPop,
    samples: [],
    warnings: []
  };

  result.warnings = buildWarnings(result);
  result.warnings.forEach(w => {
    result.events.push({
      t: w.t,
      kind: 'warning',
      warningKind: w.kind,
      label: `${w.title}：${w.detail}`,
      warning: w
    });
  });
  result.events.sort((a, b) => a.t - b.t);
  result.events.forEach((e, i) => { e.id = `e${i}`; });

  const sampleStep = Math.max(5, Math.ceil(horizon / 120));
  for (let t = 0; t <= horizon; t += sampleStep) {
    result.samples.push(ctx.frames[t]);
  }
  if (result.samples[result.samples.length - 1].t !== horizon) {
    result.samples.push(ctx.frames[horizon]);
  }
  return result;
}

function frameAt(result, time) {
  const t = Math.round(clamp(time, 0, result.horizon));
  return result.frames[t] || result.frames[result.frames.length - 1];
}

const TimelineEngine = {
  POOL_DEFS, POOL_ORDER, FINITE_POOLS, EXIT_RULES, DEFAULT_TIMELINE,
  VILL_COST, VILL_TIME, HOUSE_COST, HOUSE_TIME, FARM_COST, FARM_TIME,
  AGE_DEFS, AGE_NAMES, AGE_RANK, NEXT_AGE, AGE_PREREQ,
  RESEARCH_TECHS, RESEARCH_ORDER, RESEARCH_GROUPS, RESEARCH_ACTIVE_GROUPS, TECH_BUILDING_NAMES,
  AUTO_QUEUE_TECHS, isAutoQueueTech,
  DEFAULT_MODIFIERS, normalizeModifiers, unitTrainSeconds, buildingSeconds,
  DEFERRED_RESEARCH_BUILDINGS, isTechActive,
  TC_TECHS, TC_TECH_ORDER,
  MILITARY_UNITS, MILITARY_GROUPS, MILITARY_ORDER, MILITARY_FAMILIES,
  buildTypeOf,
  createTimeline, ratesFor, simulateTimeline, frameAt, availablePools,
  buildPoolOf, buildSpeed, DEFAULT_BUILDS,
  clamp, clone
};

if (typeof window !== 'undefined') window.TimelineEngine = TimelineEngine;
if (typeof module !== 'undefined' && module.exports) module.exports = TimelineEngine;

})();
