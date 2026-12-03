/* ============================================================
 * 经济调配计算器 — 纵向开局计划（v4）
 * 依赖 engine.js + timeline-engine.js
 * ============================================================ */
'use strict';

(function () {
  const E = window.EcoEngine;
  const T = window.TimelineEngine;
  if (!E || !T) {
    document.body.insertAdjacentHTML('afterbegin', '<div style="padding:20px;color:#d46a5e">时间轴引擎加载失败：请确认 engine.js 与 timeline-engine.js 在同一目录。</div>');
    return;
  }

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const STORAGE_KEY = 'aoe2-plan-v5';
  const PX_PER_SEC = 2.4;
  const SNAP_H = 54;
  const MOVE_H = 30;
  const MODE_KEY = 'aoe2-mode';
  const FOOD_ORDER = ['meat', 'berries', 'farm'];
  const FOOD_RES = ['meat', 'berries', 'farm'];
  const RES_NAMES = { food: '食物', wood: '木材', gold: '黄金', stone: '石头' };
  const RES_COLORS = { food: '#d96b5b', wood: '#7fa86a', gold: '#e3b74f', stone: '#9aa9b2' };
  const AUTO_BUILD_DEFS = [
    { id: 'houseAuto', name: '房屋', cost: { wood: 25 }, time: 25, age: 'dark', trigger: 'time', enabled: true, visible: false, auto: true, start: 0, from: 'meat', count: 3, returnTarget: 'source', kind: 'support', relatedPool: null, requires: [] },
    { id: 'lumberAuto', name: '伐木场', cost: { wood: 100 }, time: 35, age: 'dark', trigger: 'time', enabled: false, visible: false, auto: true, start: 0, from: 'wood', count: 0, returnTarget: 'source', kind: 'economic', relatedPool: 'wood', requires: [] },
    { id: 'millAuto', name: '磨坊', cost: { wood: 100 }, time: 35, age: 'dark', trigger: 'time', enabled: false, visible: false, auto: true, start: 0, from: 'berries', count: 0, returnTarget: 'source', kind: 'economic', relatedPool: 'berries', requires: [] },
    { id: 'goldMineAuto', name: '金矿场', cost: { wood: 100 }, time: 35, age: 'dark', trigger: 'time', enabled: false, visible: false, auto: true, start: 0, from: 'gold', count: 0, returnTarget: 'source', kind: 'economic', relatedPool: 'gold', requires: [] },
    { id: 'stoneMineAuto', name: '石矿场', cost: { wood: 100 }, time: 35, age: 'dark', trigger: 'time', enabled: false, visible: false, auto: true, start: 0, from: 'stone', count: 0, returnTarget: 'source', kind: 'economic', relatedPool: 'stone', requires: [] }
  ];
  const AUTO_BUILD_KEYS = ['house', 'lumber', 'mill', 'gold', 'stone'];
  const AUTO_BUILD_MAP = {
    lumber: { id: 'lumberAuto', source: 'wood' },
    mill: { id: 'millAuto', source: 'berries' },
    gold: { id: 'goldMineAuto', source: 'gold' },
    stone: { id: 'stoneMineAuto', source: 'stone' }
  };

  function autoDef(id) {
    return AUTO_BUILD_DEFS.find(b => b.id === id);
  }

  function mergeBuildDefs(list) {
    const out = (Array.isArray(list) ? list : []).slice();
    AUTO_BUILD_DEFS.forEach(def => {
      const found = out.find(b => b.id === def.id);
      if (!found) out.push({ ...def, cost: { ...def.cost }, requires: [] });
      else {
        found.auto = true;
        found.visible = false;
        found.cost = { ...def.cost, ...(found.cost || {}) };
      }
    });
    return out;
  }
  const TC_LABELS = {
    train: '训练中',
    age: '升时代中',
    tcTech: 'TC 科技研究中',
    food: '食物不足',
    pop_wait_house: '等待房屋',
    pop_manual: '人口已满',
    wood_house: '木材不足建房',
    planned: '已到目标人口',
    manual: '未开启自动出农',
    idle: '空闲',
    pop_other: '人口已满'
  };

  let ui = null;
  let result = null;
  let rows = [];
  let ageEarliest = null;
  let ageEarliestAge = null;
  let curveMeta = null;
  let selected = new Set();
  let dragData = null;
  let playhead = 0;
  let toastTimer = null;
  let saveTimer = null;
  let activeMode = 'timeline';

  const CSS = `
  body[data-mode="timeline"] .mode-tabs, body[data-mode="timeline"] .top-actions { display: none; }
  .plan-page { max-width: 1500px; margin: 0 auto; padding: 0 32px 48px; position: relative; z-index: 1; }
  .plan-scroll-hint { display: none; color: var(--dim, #817d70); font-size: 10px; text-align: center; padding: 4px 0 0; }
  .plan-extend-handle { position: absolute; left: 84px; right: 18px; height: 24px; border-top: 1px dashed rgba(216,181,106,.28); color: #c9b98b; font: 10px/24px var(--mono, Consolas, monospace); text-align: center; cursor: ns-resize; user-select: none; }
  .plan-extend-handle:hover { color: #f1d48a; background: rgba(216,181,106,.05); }
  .plan-toolbar { display: flex; align-items: flex-end; justify-content: space-between; gap: 20px; margin: 8px 0 10px; }
  .plan-eyebrow { color: var(--gold, #d8b56a); font-size: 9px; letter-spacing: .22em; margin-bottom: 4px; }
  .plan-h2 { margin: 0; font-family: var(--serif, Georgia, serif); font-size: clamp(20px, 2.2vw, 30px); letter-spacing: .06em; color: #f3ead6; font-weight: 600; }
  .plan-h2 span { color: var(--gold, #d8b56a); font-size: 12px; letter-spacing: .08em; margin-left: 8px; }
  .plan-sub { margin: 5px 0 0; color: var(--muted, #9f9b8d); font-size: 12px; }
  .plan-actions { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; justify-content: flex-end; }
  .plan-clock { color: var(--gold, #d8b56a); font-family: var(--mono, Consolas, monospace); font-size: 14px; border: 1px solid rgba(216,181,106,.2); padding: 7px 10px; border-radius: 2px; }
  .plan-btn { border: 1px solid rgba(216,181,106,.22); background: rgba(216,181,106,.07); color: #d8d1bf; border-radius: 2px; padding: 7px 10px; font-size: 11px; cursor: pointer; }
  .plan-btn:hover { border-color: rgba(216,181,106,.55); color: #f4e6c6; }
  .plan-btn.ghost { background: transparent; color: var(--muted, #9f9b8d); }
  .plan-auto-note { color: var(--dim, #6d6a60); font-size: 10px; letter-spacing: .04em; margin: 0 0 10px; }
  .plan-settings { border: 1px solid rgba(216,181,106,.12); background: rgba(255,255,255,.015); margin: 0 0 14px; padding: 9px 12px; }
  .plan-settings summary { cursor: pointer; color: var(--muted, #9f9b8d); font-size: 11px; letter-spacing: .06em; }
  .plan-settings summary span { color: var(--dim, #6d6a60); font-size: 10px; margin-left: 8px; }
  .plan-settings-grid { display: grid; grid-template-columns: repeat(7, minmax(86px, 1fr)); gap: 8px; margin-top: 10px; }
  .plan-settings-grid label { color: var(--dim, #817d70); font-size: 9px; display: flex; flex-direction: column; gap: 3px; }
  .plan-settings-grid input, .plan-settings-grid select { width: 100%; box-sizing: border-box; background: #101611; border: 1px solid rgba(216,181,106,.16); color: #ddd5c4; padding: 5px 6px; font: inherit; font-size: 11px; border-radius: 2px; }
  .plan-settings-checks { display: flex; flex-wrap: wrap; gap: 10px 16px; margin-top: 9px; color: var(--muted, #9f9b8d); font-size: 10px; align-items: center; }
  .plan-settings-checks label { display: flex; align-items: center; gap: 4px; }
  .plan-settings-checks input { accent-color: #c9a65f; }
  .plan-eff { margin-left: auto; color: var(--gold, #d8b56a); font-family: var(--mono, Consolas, monospace); }
  .plan-summary { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 1px; background: rgba(216,181,106,.12); border: 1px solid rgba(216,181,106,.12); margin: 0 0 14px; }
  .plan-kpi { background: #0d120d; padding: 9px 11px; min-width: 0; }
  .plan-kpi b { display: block; color: #e9dfca; font-family: var(--mono, Consolas, monospace); font-size: 20px; font-weight: 500; line-height: 1.1; }
  .plan-kpi b.food { color: #d98270; } .plan-kpi b.wood { color: #8fb879; } .plan-kpi b.gold { color: #e3b74f; } .plan-kpi b.stone { color: #aab8c0; }
  .plan-kpi span { display: block; margin-top: 3px; color: var(--dim, #7d786c); font-size: 9px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .plan-settings-note { grid-column: 1 / -1; color: #9a8e7b; font-size: 9px; padding: 2px 0; }
  .plan-kpi.has-idle { box-shadow: inset 0 0 0 1px #9c6d78; background: #140f10; }
  .plan-kpi.has-idle span { color: #d59a9a; }
  .plan-card { border: 1px solid rgba(216,181,106,.18); background: rgba(8,12,8,.72); margin: 0 0 16px; }
  .plan-card-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 12px; border-bottom: 1px solid rgba(216,181,106,.12); }
  .plan-card-head h3 { margin: 0; color: #e4d8c1; font-family: var(--serif, Georgia, serif); font-size: 14px; font-weight: 500; letter-spacing: .06em; }
  .plan-card-head h3 span { color: var(--dim, #797469); font-family: var(--sans, system-ui, sans-serif); font-size: 9px; letter-spacing: .04em; margin-left: 6px; }
  .plan-food-target { color: var(--dim, #817d70); font-size: 9px; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
  .plan-food-target select { background: #111711; color: #d9d2c2; border: 1px solid rgba(216,181,106,.18); font-size: 10px; padding: 3px 5px; }
  .plan-food-target #planFoodComp { color: var(--muted, #9f9b8d); max-width: 250px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .plan-scroll { overflow-x: auto; }
  .plan-head, .plan-row { display: grid; grid-template-columns: 74px 190px repeat(5, minmax(122px, 1fr)); min-width: 1040px; }
  .plan-head { position: sticky; top: 0; z-index: 5; background: #101611; border-bottom: 1px solid rgba(216,181,106,.2); }
  .plan-head > div { padding: 8px 9px; color: var(--gold, #d8b56a); font-size: 10px; letter-spacing: .05em; border-right: 1px solid rgba(216,181,106,.1); }
  .plan-head > div:last-child { border-right: 0; }
  .plan-head small { display: block; color: var(--dim, #706b60); font-size: 8px; font-weight: 400; margin-top: 2px; }
  .plan-board { position: relative; min-width: 850px; background: #0a0f0a; }
  .plan-row { position: absolute; left: 0; right: 0; align-items: stretch; border-top: 1px solid rgba(216,181,106,.08); background: rgba(255,255,255,.005); }
  .plan-row.active { background: rgba(216,181,106,.06); }
  .plan-row.birth { background: rgba(216,181,106,.018); }
  .plan-row.move { display: grid; }
  .plan-move-line { position: absolute; left: 0; right: 0; height: 1px; background: rgba(216,181,106,.34); z-index: 6; pointer-events: none; }
  .plan-move-line::before { content: ""; position: absolute; left: 0; top: -2px; width: 5px; height: 5px; background: #d8b56a; border-radius: 50%; opacity: .9; }
  .plan-move-anchor { position: absolute; left: 54px; width: 18px; height: 16px; padding: 0; transform: translateY(-8px); border: 1px solid rgba(216,181,106,.55); border-radius: 50%; background: #11170f; color: #efd18b; font: 10px/14px var(--mono, Consolas, monospace); text-align: center; cursor: pointer; z-index: 10; box-shadow: 0 0 0 2px rgba(10,15,10,.8); }
  .plan-move-anchor:hover { color: #fff1c8; border-color: #f1d48a; transform: translateY(-8px) scale(1.18); }
  .plan-move-anchor.cluster { width: auto; min-width: 26px; padding: 0 3px; border-radius: 2px; }
  .plan-move-tip { position: fixed; z-index: 320; min-width: 210px; max-width: 300px; padding: 8px 10px; border: 1px solid rgba(216,181,106,.32); background: #111a17; color: #d9d2bd; font-size: 10px; line-height: 1.55; box-shadow: 0 8px 24px rgba(0,0,0,.6); pointer-events: auto; }
  .plan-move-tip[hidden] { display: none !important; }
  .plan-move-tip .tip-title { color: var(--gold, #d8b56a); font-weight: 600; margin-bottom: 5px; }
  .plan-move-item { display: flex; align-items: center; gap: 6px; padding: 3px 0; border-top: 1px solid rgba(216,181,106,.08); }
  .plan-move-item > span { flex: 1; min-width: 0; }
  .plan-move-item > span b { color: #e5d6b9; font-weight: 500; }
  .plan-move-item .plan-del, .plan-move-item .plan-node-resume { flex: 0 0 auto; }
  .plan-move-tip .tip-line { color: #8e897c; margin-top: 4px; }
  .plan-row > div { min-width: 0; border-right: 1px solid rgba(216,181,106,.06); padding: 5px 9px; display: flex; align-items: center; }
  .plan-row > div:last-child { border-right: 0; }
  .plan-time { color: var(--gold, #d8b56a); font-family: var(--mono, Consolas, monospace); font-size: 11px; gap: 4px; }
  .plan-row-diamond { color: #c6a35b; font-size: 9px; }
  .plan-tc { gap: 7px; overflow: hidden; }
  .plan-pop { color: #ede2ca; font-family: var(--mono, Consolas, monospace); font-size: 17px; min-width: 15px; }
  .plan-archive { display: flex; flex-wrap: wrap; gap: 3px; align-items: center; }
  .plan-sq { display: inline-block; width: 16px; height: 16px; background: var(--pc); border: 1px solid rgba(255,255,255,.18); border-radius: 2px; box-shadow: inset 0 0 0 1px rgba(0,0,0,.18); }
  .plan-sq.redirected { background: transparent; border: 1px dashed var(--pc); }
  .plan-sq.editable { cursor: pointer; }
  .plan-sq.editable:hover { outline: 2px solid #f1d48a; outline-offset: 1px; }
  .plan-plus { width: 16px; height: 16px; padding: 0; line-height: 14px; text-align: center; border: 1px dashed rgba(216,181,106,.5); background: rgba(216,181,106,.05); color: #d8b56a; font-size: 13px; cursor: pointer; border-radius: 2px; flex: 0 0 16px; }
  .plan-plus:hover { background: rgba(216,181,106,.2); color: #fff1cb; }
  .plan-tc-small { color: var(--dim, #817d70); font-size: 9px; white-space: nowrap; }
  .plan-diamond { color: #d8b56a; font-size: 11px; }
  .plan-pool { overflow: hidden; }
  .plan-pool.dragover { outline: 1px dashed rgba(216,181,106,.85); outline-offset: -3px; background: rgba(216,181,106,.07); }
  .plan-alert-rail { position: absolute; left: 0; top: 0; bottom: 0; width: 28px; z-index: 9; pointer-events: none; }
  .plan-alert-rail::before { content: ""; position: absolute; left: 12px; top: 0; bottom: 0; width: 1px; background: rgba(216,181,106,.24); }
  .plan-alert-dot { position: absolute; left: 2px; width: 20px; height: 20px; padding: 0; border: 2px solid #0a0f0a; border-radius: 50%; transform: translateY(-10px); cursor: pointer; pointer-events: auto; box-shadow: 0 0 0 2px rgba(216,181,106,.38), 0 0 10px rgba(216,181,106,.22); font: 800 12px/1 system-ui, sans-serif; color: #fff; display: flex; align-items: center; justify-content: center; }
  .plan-alert-dot::after { content: "!"; text-shadow: 0 1px 1px #000; }
  .plan-alert-dot.meat_depleted, .plan-alert-dot.food_short { background: #d96b5b; box-shadow: 0 0 0 1px rgba(217,107,91,.6), 0 0 7px rgba(217,107,91,.35); }
  .plan-alert-dot.farm_wood_short, .plan-alert-dot.wood_short_for_house { background: #d8b56a; box-shadow: 0 0 0 1px rgba(216,181,106,.6); }
  .plan-alert-dot.idle { background: #c99a55; }
  .plan-alert-dot.pop_blocked { background: #a77db5; }
  .plan-alert-dot.build_short { background: #e08b6e; box-shadow: 0 0 0 1px rgba(224,139,110,.7), 0 0 7px rgba(224,139,110,.35); }
  .plan-alert-dot.build_wait_source { background: #8aa6c4; box-shadow: 0 0 0 1px rgba(138,166,196,.65); }
  .plan-alert-dot.plan_rejected { background: #d96b5b; box-shadow: 0 0 0 1px rgba(217,107,91,.8), 0 0 7px rgba(217,107,91,.45); }
  .plan-alert-dot.plan_delayed { background: #d8b56a; box-shadow: 0 0 0 1px rgba(216,181,106,.7); }
  .plan-alert-dot:hover { transform: translateY(-10px) scale(1.18); z-index: 3; }
  .plan-icons { display: flex; flex-wrap: wrap; gap: 3px; align-content: center; width: 100%; max-height: 46px; overflow: hidden; }
  .plan-icon { width: var(--sz); height: var(--sz); padding: 0; line-height: calc(var(--sz) - 2px); text-align: center; background: var(--pc); color: rgba(0,0,0,.65); border: 1px solid rgba(255,255,255,.28); border-radius: 2px; font-size: 8px; font-family: sans-serif; cursor: grab; flex: 0 0 var(--sz); }
  .plan-icon:hover { filter: brightness(1.15); }
  .plan-icon.selected { outline: 2px solid #f1d48a; outline-offset: 1px; }
  .plan-icon.idle { color: #a6a6a6; border-style: dashed; border-color: rgba(180,180,180,.45); cursor: pointer; }
  .plan-icon.build { color: #dce8f7; background: #34404f; border-color: #6b7d91; font-size: 8px; letter-spacing: 0; }
  .plan-icon.generic-idle { color: #aab2a9; }
  .plan-icon.dragging { opacity: .45; }
  .plan-empty { color: rgba(216,181,106,.2); font-size: 13px; }
  .plan-playhead { position: absolute; left: 0; right: 0; height: 1px; background: rgba(216,181,106,.72); z-index: 8; pointer-events: none; }
  .plan-playhead::before { content: ""; position: absolute; left: 0; top: -3px; width: 6px; height: 6px; border-radius: 50%; background: #d8b56a; }
  .plan-playhead button { position: absolute; left: 2px; top: -12px; width: 24px; height: 23px; padding: 0; border: 1px solid rgba(216,181,106,.55); background: #11170f; color: #e8d5a9; font-size: 10px; line-height: 21px; cursor: pointer; pointer-events: auto; z-index: 9; border-radius: 2px; opacity: .55; }
  .plan-playhead button:hover { opacity: 1; background: #262113; }
  .plan-age-band { position: absolute; left: 74px; width: 190px; z-index: 4; pointer-events: none; background: linear-gradient(180deg, rgba(216,181,106,.22), rgba(216,181,106,.08)); border-left: 2px solid rgba(216,181,106,.85); border-right: 1px solid rgba(216,181,106,.35); display: flex; align-items: flex-start; justify-content: center; }
  .plan-age-band span { margin-top: 3px; padding: 1px 4px; color: #f1d48a; background: rgba(10,15,10,.78); font: 9px/1.3 var(--mono, Consolas, monospace); white-space: nowrap; }
  .plan-age-marker { position: absolute; left: 52px; z-index: 11; transform: translateY(-50%); display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; padding: 0; border: 1px solid rgba(216,181,106,.55); border-radius: 2px; background: rgba(27,22,9,.92); color: #f1d48a; font-size: 11px; cursor: pointer; box-shadow: 0 0 0 2px rgba(10,15,10,.55); }
  .plan-age-marker:hover { border-color: #fff1c8; color: #fff6d8; background: #2b2410; }
  .plan-age-marker span { font-size: 11px; line-height: 1; }
  .plan-age-time { margin-left: auto; min-width: 16px; height: 15px; padding: 0 3px; border: 1px solid rgba(216,181,106,.55); border-radius: 2px; background: rgba(216,181,106,.08); color: #f1d48a; font-size: 8px; line-height: 13px; cursor: pointer; flex: 0 0 auto; }
  .plan-age-time:hover { border-color: #fff1c8; background: rgba(216,181,106,.2); }
  .plan-age-time.done { cursor: default; color: #c8ad72; border-color: rgba(216,181,106,.24); background: transparent; }
  .plan-tctech-time { margin-left: auto; min-width: 16px; height: 15px; padding: 0 3px; border: 1px solid rgba(127,174,191,.55); border-radius: 2px; background: rgba(127,174,191,.10); color: #a9d4e2; font-size: 8px; line-height: 13px; cursor: pointer; flex: 0 0 auto; }
  .plan-tctech-time:hover { border-color: #d7f4ff; background: rgba(127,174,191,.24); }
  .plan-tctech-time.done { cursor: default; color: #8fb8c4; border-color: rgba(127,174,191,.26); background: transparent; }
  .plan-tctech-band { position: absolute; left: 74px; width: 190px; z-index: 3; pointer-events: none; background: linear-gradient(180deg, rgba(127,174,191,.18), rgba(127,174,191,.06)); border-left: 2px solid rgba(127,174,191,.8); }
  .plan-tctech-band span { position: absolute; left: 4px; top: 2px; color: #c3e6f1; background: rgba(10,15,10,.76); font: 9px/1.3 var(--mono, Consolas, monospace); white-space: nowrap; padding: 1px 3px; }
  .plan-row.age-start { background: rgba(216,181,106,.05); }
  .plan-row.age-end { background: rgba(216,181,106,.08); }

  .plan-hover { position: absolute; left: 0; right: 0; height: 1px; border-top: 1px dashed rgba(216,181,106,.55); z-index: 7; display: none; pointer-events: none; }
  .plan-hover.on { display: block; }
  .plan-hover > span { position: absolute; left: 34px; top: -16px; color: #e8d5a9; background: #10160f; border: 1px solid rgba(216,181,106,.3); padding: 1px 4px; font: 9px/13px var(--mono, Consolas, monospace); }
  .plan-hover > button { position: absolute; left: 4px; top: -13px; width: 24px; height: 22px; padding: 0; border: 1px solid rgba(216,181,106,.6); background: #11170f; color: #f1d48a; font-size: 10px; line-height: 20px; cursor: pointer; pointer-events: auto; border-radius: 2px; }
  .plan-node-del { margin-left: auto; width: 18px; height: 18px; padding: 0; border: 1px solid rgba(216,181,106,.2); background: transparent; color: #b77a62; font-size: 13px; line-height: 16px; cursor: pointer; border-radius: 2px; }
  .plan-node-del:hover { color: #ffb59d; border-color: rgba(255,140,110,.55); }
  .plan-node-resume { width: auto; height: 18px; padding: 0 5px; border: 1px solid rgba(141,183,112,.35); background: rgba(141,183,112,.08); color: #a8ce8e; font-size: 10px; line-height: 16px; cursor: pointer; border-radius: 2px; }
  .plan-node-resume:hover { color: #d9f3c8; border-color: rgba(141,183,112,.7); }
  .plan-hint { padding: 7px 12px; color: var(--dim, #817d70); font-size: 9px; border-top: 1px solid rgba(216,181,106,.08); }
  .plan-pool-tip { position: fixed; z-index: 300; min-width: 138px; max-width: 230px; padding: 8px 10px; border: 1px solid rgba(216,181,106,.3); background: #111a17; color: #d9d2bd; font-size: 10px; line-height: 1.55; box-shadow: 0 8px 24px rgba(0,0,0,.55); pointer-events: none; }
  .plan-pool-tip[hidden] { display: none !important; }
  .plan-pool-tip .tip-title { color: var(--gold, #d8b56a); font-weight: 600; margin-bottom: 4px; }
  .plan-pool-tip .tip-line { display: flex; justify-content: space-between; gap: 12px; color: #9f9b8d; }
  .plan-pool-tip .tip-line b { color: #d9d2bd; font-weight: 500; }
  .plan-assign { margin: -8px 0 14px; padding: 0 3px; color: #817d70; font-size: 9px; line-height: 1.6; }
  .plan-assign b { color: #bdb5a0; font-weight: 500; }
  .plan-alert-legend { display: inline-flex; align-items: center; gap: 4px; margin-left: 8px; color: #817d70; }
  .plan-alert-legend i { display: inline-block; width: 7px; height: 7px; border-radius: 50%; }
  .plan-moves { padding: 6px 12px 10px; border-top: 1px solid rgba(216,181,106,.08); }
  .plan-move-title { color: var(--gold, #d8b56a); font-size: 10px; margin: 2px 0 4px; }
  .plan-move-title span { color: var(--dim, #817d70); font-size: 9px; margin-left: 6px; }
  .plan-move-row { display: flex; align-items: center; gap: 10px; color: var(--muted, #9f9b8d); font-size: 10px; padding: 2px 0; }
  .plan-move-row b { color: #d9d0bd; font-weight: 500; }
  .plan-link { border: 0; background: transparent; color: var(--gold, #d8b56a); font-family: var(--mono, Consolas, monospace); font-size: 10px; cursor: pointer; padding: 0; }
  .plan-del { margin-left: auto; border: 1px solid rgba(216,181,106,.15); background: transparent; color: #a68162; cursor: pointer; font-size: 12px; line-height: 16px; width: 18px; height: 18px; }
  .plan-del:hover { color: #e79b86; border-color: rgba(231,155,134,.5); }
  .plan-muted { color: var(--dim, #817d70); font-size: 10px; }
  .plan-builds { padding: 10px 12px 12px; display: grid; gap: 8px; }
  .plan-build-row { display: grid; grid-template-columns: 1.1fr 88px 88px 86px 68px 54px 104px 28px; gap: 8px; align-items: end; padding: 8px 9px; border: 1px solid rgba(216,181,106,.13); background: rgba(255,255,255,.015); }
  .plan-build-status { grid-column: 1 / -1; }
  .plan-build-chart-card { padding: 0; overflow: hidden; }
  .plan-build-chart-card summary { list-style: none; cursor: pointer; display: flex; align-items: baseline; gap: 8px; padding: 10px 12px; border-bottom: 1px solid rgba(216,181,106,.12); }
  .plan-build-chart-card summary::-webkit-details-marker { display: none; }
  .plan-build-chart-card summary h3 { margin: 0; font-size: 12px; color: var(--gold); font-weight: 500; letter-spacing: .12em; }
  .plan-build-chart-card summary small { color: #6f6a5e; font-size: 9px; }
  .plan-build-chart { padding: 8px 12px 10px; min-height: 120px; }
  .plan-build-chart svg { display: block; width: 100%; height: auto; }
  .plan-build-chart .bc-label { fill: #8e897b; font-size: 8px; font-family: var(--sans); }
  .plan-build-chart .bc-playhead-label { fill: #f1d48a; font-size: 9px; font-weight: 600; }
  .plan-build-chart .bc-bar { cursor: pointer; }
  .plan-build-chart .bc-bar:hover { filter: brightness(1.3); }
  .plan-build-chart svg { cursor: crosshair; }
  .plan-build-chart-info { padding: 0 12px 10px; color: #a49c8a; font-size: 9px; min-height: 14px; }
  .plan-build-del, .plan-build-withdraw { align-self: end; height: 30px; border: 1px solid rgba(216,181,106,.18); background: transparent; color: #b9a67b; cursor: pointer; font-size: 15px; line-height: 1; }
  .plan-build-del:hover { color: #f08b7c; border-color: rgba(240,139,124,.5); }
  .plan-build-withdraw:hover { color: #93a6bf; border-color: rgba(147,166,191,.5); }
  .plan-build-row.on { border-color: rgba(216,181,106,.34); background: rgba(216,181,106,.035); }
  .plan-build-main { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
  .plan-build-main label { display: flex; align-items: center; gap: 6px; color: #d9d0bb; font-size: 11px; }
  .plan-build-main input { accent-color: #c9a65f; }
  .plan-build-meta { color: #817d70; font-size: 9px; }
  .plan-build-field { display: flex; flex-direction: column; gap: 3px; color: #817d70; font-size: 9px; }
  .plan-build-field input, .plan-build-field select { width: 100%; box-sizing: border-box; background: #101611; border: 1px solid rgba(216,181,106,.16); color: #ddd5c4; padding: 4px 5px; font: inherit; font-size: 10px; border-radius: 2px; }
  .plan-build-send { height: 25px; border: 1px solid rgba(141,183,112,.4); background: rgba(141,183,112,.08); color: #b9d9a4; font-size: 10px; cursor: pointer; border-radius: 2px; }
  .plan-build-send:hover { border-color: rgba(141,183,112,.75); color: #e0f4d4; }
  .plan-build-status { grid-column: 1 / -1; color: #9a8e7b; font-size: 9px; }
  .plan-build-status.building { color: #d8b56a; }
  .plan-build-status.done { color: #9fc98b; }
  .plan-build-status.blocked { color: #e58f79; }
  .plan-auto-rules { display: flex; flex-wrap: wrap; gap: 7px 14px; align-items: center; padding: 9px 2px 3px; color: #9f9b8d; font-size: 9px; }
  .plan-auto-rules b { color: var(--gold, #d8b56a); font-size: 9px; margin-right: 2px; }
  .plan-auto-rules label { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
  .plan-auto-rules input { accent-color: #b08a4a; }
  .plan-auto-note { flex-basis: 100%; color: #d79a72; font-size: 9px; }
  .plan-auto-note::before { content: '! '; color: #e08b6e; }
  .plan-build-addbar { display: flex; gap: 10px; align-items: center; padding: 8px 2px 0; color: #706b60; font-size: 9px; }
  .plan-build-add { height: 25px; padding: 0 12px; border: 1px dashed rgba(216,181,106,.4); background: transparent; color: #d8b56a; font-size: 10px; cursor: pointer; border-radius: 2px; }
  .plan-build-add:hover { border-style: solid; background: rgba(216,181,106,.06); }
  .plan-build-age { color: #6f6a5e; font-size: 9px; }
  .plan-build-tags { display: inline-flex; gap: 3px; flex-wrap: wrap; margin-left: 5px; vertical-align: middle; }
  .plan-build-tags i { font-style: normal; font-size: 8px; line-height: 14px; padding: 0 4px; border: 1px solid rgba(216,181,106,.22); color: #b9a67b; border-radius: 2px; }
  .plan-build-tags i.plan-tag-water { border-color: rgba(126,161,190,.4); color: #9fb9d0; }
  .plan-build-tags i.plan-tag-civ { border-color: rgba(189,143,196,.35); color: #c4a6c8; }
  .plan-build-tags i.plan-tag-special { border-color: rgba(194,116,93,.35); color: #c69682; }
  .plan-farm-card summary { list-style: none; cursor: pointer; }
  .plan-farm-card summary::-webkit-details-marker { display: none; }
  .plan-farm-card summary h3::before { content: '▸ '; color: #8c826e; }
  .plan-farm-card[open] summary h3::before { content: '▾ '; }
  .plan-farm-body { padding: 10px 12px 12px; }
  .plan-farm-summary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-bottom: 9px; }
  .plan-farm-stat { border: 1px solid rgba(216,181,106,.13); background: rgba(255,255,255,.015); padding: 7px 8px; display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
  .plan-farm-stat span { color: #8e8879; font-size: 9px; flex-basis: 100%; }
  .plan-farm-stat b { color: #d8b56a; font-size: 17px; font-weight: 500; }
  .plan-farm-stat small { color: #6f6a5e; font-size: 9px; }
  .plan-farm-toggle { display: inline-flex; align-items: center; gap: 6px; color: #b9b19f; font-size: 10px; cursor: pointer; margin-bottom: 6px; }
  .plan-farm-toggle input { accent-color: #b08a4a; }
  @media (max-width: 780px) { .plan-farm-summary { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  .plan-tech-add { display: flex; align-items: center; gap: 8px; padding: 10px 12px 0; flex-wrap: wrap; }
  .plan-tech-add select { min-width: 190px; background: #101611; border: 1px solid rgba(216,181,106,.22); color: #ddd5c4; padding: 5px 7px; font: inherit; font-size: 10px; border-radius: 2px; }
  .plan-tech-add button { height: 27px; padding: 0 11px; border: 1px solid rgba(141,183,112,.4); background: rgba(141,183,112,.08); color: #b9d9a4; font-size: 10px; cursor: pointer; border-radius: 2px; }
  .plan-tech-add button:hover:not(:disabled) { border-color: rgba(141,183,112,.8); background: rgba(141,183,112,.15); }
  .plan-tech-add button:disabled { opacity: .35; cursor: default; }
  .plan-tech-buildings { margin-left: auto; color: #817d70; font-size: 9px; white-space: nowrap; }
  .plan-tech-buildings b { color: #bdb5a0; font-weight: 500; }
  .plan-tech-list { display: grid; gap: 6px; padding: 9px 12px 11px; }
  .plan-tech-empty { padding: 10px; border: 1px dashed rgba(216,181,106,.18); color: #817d70; font-size: 10px; line-height: 1.6; }
  .plan-tech-row { display: grid; grid-template-columns: 22px minmax(150px, 1fr) minmax(250px, 330px) minmax(100px, 140px) auto; gap: 8px; align-items: center; padding: 7px 9px; border: 1px solid rgba(216,181,106,.14); background: rgba(255,255,255,.015); }
  .plan-tech-row.done { border-color: rgba(141,183,112,.3); background: rgba(141,183,112,.035); }
  .plan-tech-row.researching { border-color: rgba(216,181,106,.36); background: rgba(216,181,106,.045); }
  .plan-tech-order { color: #6f6a5e; font: 10px/1 var(--mono, Consolas, monospace); text-align: center; }
  .plan-tech-main { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .plan-tech-main b { color: #ddd2b9; font-weight: 500; font-size: 11px; }
  .plan-tech-meta { color: #817d70; font-size: 9px; line-height: 1.45; }
  .plan-tech-trigger { display: flex; align-items: center; gap: 6px; color: #817d70; font-size: 9px; flex-wrap: nowrap; white-space: nowrap; }
  .plan-tech-trigger select, .plan-tech-trigger input { flex: 0 0 auto; width: auto; height: 21px; background: #101611; border: 1px solid rgba(216,181,106,.18); color: #cfc7b3; font: inherit; font-size: 9px; border-radius: 2px; }
  .plan-tech-trigger select { padding: 0 4px; }
  .plan-tech-trigger input { width: 56px; padding: 0 4px; }
  .plan-tech-state.rejected { color: #f08b7c; }
  .plan-tech-state { font-size: 10px; color: #9f9b8d; text-align: right; white-space: nowrap; }
  .plan-tech-state.done { color: #9fc98b; }
  .plan-tech-state.researching { color: #f1d48a; }
  .plan-tech-state.resource, .plan-tech-state.age, .plan-tech-state.building, .plan-tech-state.busy { color: #e0a06e; }
  .plan-tech-state.ready { color: #a8ce8e; }
  .plan-tech-actions { display: inline-flex; gap: 3px; justify-content: flex-end; }
  .plan-tech-actions button { width: 21px; height: 21px; padding: 0; border: 1px solid rgba(216,181,106,.18); background: transparent; color: #b9a67b; font-size: 11px; line-height: 19px; cursor: pointer; border-radius: 2px; }
  .plan-tech-actions button:hover:not(:disabled) { color: #fff1c8; border-color: rgba(216,181,106,.55); }
  .plan-mil-add { display: flex; align-items: center; gap: 8px; padding: 10px 12px 0; flex-wrap: wrap; }
  .plan-mil-add select { height: 27px; padding: 0 6px; border: 1px solid rgba(199,139,107,.35); background: #0d120d; color: #ddd2b9; font-size: 10px; border-radius: 2px; }
  .plan-mil-add button { height: 27px; padding: 0 11px; border: 1px solid rgba(199,139,107,.45); background: rgba(199,139,107,.08); color: #e8c3ae; font-size: 10px; cursor: pointer; border-radius: 2px; }
  .plan-mil-add button:hover:not(:disabled) { border-color: rgba(199,139,107,.8); background: rgba(199,139,107,.16); }
  .plan-mil-upgrades { display: flex; align-items: center; gap: 10px; padding: 7px 12px 0; flex-wrap: wrap; min-height: 18px; }
  .plan-mil-upgrade { display: inline-flex; align-items: center; gap: 4px; color: #b9ab8f; font-size: 10px; cursor: pointer; }
  .plan-mil-upgrade input { accent-color: #9a86d0; }
  .plan-mil-upgrade-hint { color: #6f6a5c; font-size: 9px; }

  .plan-mil-new { display: flex; align-items: center; gap: 4px; color: #a99f8c; font-size: 9px; white-space: nowrap; }
  .plan-mil-new[hidden] { display: none !important; }
  .plan-mil-new input { height: 24px; border: 1px solid rgba(199,139,107,.3); background: #0d120d; color: #ddd2b9; font-size: 10px; padding: 0 4px; border-radius: 2px; }
  .plan-mil-new input[data-mil-new="qty"] { width: 42px; }
  .plan-mil-new input[data-mil-new="target"] { width: 52px; }
  .plan-mil-new input[data-mil-new="start"],
  .plan-mil-new input[data-mil-new="end"] { width: 60px; }
  .plan-mil-gate { color: #d9b36b; font-size: 9px; line-height: 1.35; max-width: 430px; }
  .plan-mil-gate.ok { color: #8fbf7a; }
.plan-mil-auto { display:inline-flex; align-items:center; gap:5px; color:#a9b39d; font-size:12px; }
.plan-mil-auto input { accent-color:#c8a85a; }
.plan-tech-auto { color:#8fbf7a; font-style:normal; }
.plan-tech-menu-note { padding:6px 10px 8px; color:#9aa38c; font-size:11px; line-height:1.5; border-bottom:1px solid #2a3326; }
  .plan-mil-count { margin-left: auto; color: #817d70; font-size: 9px; white-space: nowrap; }
  .plan-mil-list { display: grid; gap: 6px; padding: 9px 12px 11px; }
  .plan-mil-empty { padding: 10px; border: 1px dashed rgba(199,139,107,.18); color: #817d70; font-size: 10px; line-height: 1.6; }
  .plan-mil-row { display: grid; grid-template-columns: 22px minmax(150px,1fr) minmax(100px,140px) auto; gap: 8px; align-items: center; padding: 7px 9px; border: 1px solid rgba(199,139,107,.16); background: rgba(255,255,255,.015); }
  .plan-mil-main { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .plan-mil-main b { color: #ddd2b9; font-weight: 500; font-size: 11px; }
  .plan-mil-meta { color: #817d70; font-size: 9px; line-height: 1.45; }
  .plan-mil-target { display: flex; align-items: center; gap: 5px; color: #a9a594; font-size: 9px; line-height: 1.6; flex-wrap: wrap; }
  .plan-mil-target input { height: 21px; border: 1px solid rgba(199,139,107,.25); background: #0d120d; color: #ddd2b9; font-size: 10px; padding: 0 5px; outline: none; border-radius: 2px; }
  .plan-mil-target input[data-mil-field="qty"] { width: 46px; }
  .plan-mil-target input[data-mil-field="target"] { width: 58px; }
  .plan-mil-target input[data-mil-field="start"],
  .plan-mil-target input[data-mil-field="end"] { width: 58px; }
  .plan-mil-row.is-order { border-left-color: rgba(216,181,106,.55); }
  .plan-mil-state { font-size: 10px; color: #9f9b8d; text-align: right; white-space: nowrap; }
  .plan-mil-state.done { color: #9fc98b; }
  .plan-mil-state.training { color: #f1d48a; }
  .plan-mil-state.building, .plan-mil-state.busy, .plan-mil-state.resource, .plan-mil-state.pop { color: #e0a06e; }
  .plan-mil-state.trigger, .plan-mil-state.target_priority { color: #d8b56a; }
  .plan-mil-state.ended { color: #9f9785; }
  .plan-mil-actions button { width: 21px; height: 21px; padding: 0; border: 1px solid rgba(216,181,106,.18); background: transparent; color: #b9a67b; font-size: 11px; line-height: 19px; cursor: pointer; border-radius: 2px; }
  .plan-mil-gantt-card { margin: 0 12px 11px; border: 1px solid rgba(199,139,107,.16); background: rgba(8,12,8,.35); }
  .plan-mil-gantt-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; padding: 8px 10px 2px; }
  .plan-mil-gantt-head h4 { margin: 0; color: #d8c9a9; font-size: 10px; font-weight: 500; letter-spacing: .08em; }
  .plan-mil-gantt-head span { color: #6f6a5c; font-size: 9px; }
  .plan-mil-gantt-head em { margin-left: auto; color: #8fbf7a; font-size: 9px; font-style: normal; }
  .plan-mil-gantt { padding: 2px 8px 0; overflow: hidden; }
  .plan-mil-gantt svg { display: block; width: 100%; height: auto; cursor: crosshair; }
  .plan-mil-gantt .mg-label { fill: #8e897b; font-size: 8px; font-family: var(--sans); }
  .plan-mil-gantt .mg-label.mg-row-label { fill: #bdb29a; font-size: 9px; }
  .plan-mil-gantt .mg-label.mg-target-label { fill: #d8b56a; font-size: 8px; }
  .plan-mil-gantt .mg-label.mg-head-label { fill: #f1d48a; font-size: 9px; font-weight: 600; }
  .plan-mil-gantt .mg-bar { cursor: pointer; }
  .plan-mil-gantt .mg-bar:hover { filter: brightness(1.3); }
  .plan-mil-gantt .mg-row-line { stroke: rgba(216,181,106,.08); }
  .plan-mil-gantt .mg-target-line { stroke: rgba(216,181,106,.55); stroke-dasharray: 3 4; }
  .plan-mil-gantt .mg-order-window { fill: rgba(216,181,106,.06); stroke: rgba(216,181,106,.22); stroke-dasharray: 4 4; }
  .plan-mil-gantt-info { padding: 4px 10px 7px; color: #9f9785; font-size: 9px; line-height: 1.45; min-height: 13px; }
  .plan-mil-gantt-legend { display: flex; align-items: center; gap: 12px; padding: 0 10px 8px; color: #7f7a6c; font-size: 8px; flex-wrap: wrap; }
  .plan-mil-gantt-legend i { display: inline-block; width: 8px; height: 8px; margin-right: 3px; border-radius: 1px; vertical-align: -1px; }
  .plan-mil-gantt-legend .mg-legend-target { display: inline-block; width: 12px; height: 0; border-top: 1px dashed #d8b56a; vertical-align: 2px; margin-right: 3px; }
  .plan-mil-gantt-legend .mg-legend-order { display: inline-block; width: 12px; height: 8px; border: 1px dashed rgba(216,181,106,.45); background: rgba(216,181,106,.08); border-radius: 1px; vertical-align: -1px; margin-right: 3px; }
  .plan-tech-actions button:disabled { opacity: .25; cursor: default; }
  .plan-tech-actions button[data-tech-action="remove"]:hover { color: #f08b7c; border-color: rgba(240,139,124,.5); }
  .plan-tech-menu { min-width: 360px; max-width: 520px; }
  .plan-tech-group { border-bottom: 1px solid rgba(216,181,106,.08); }
  .plan-tech-group > summary { cursor: pointer; list-style: none; user-select: none; display: flex; align-items: center; gap: 6px; }
  .plan-tech-group > summary::-webkit-details-marker { display: none; }
  .plan-tech-group > summary::before { content: '▸'; color: #8a744a; font-size: 9px; width: 10px; }
  .plan-tech-group[open] > summary::before { content: '▾'; }
  .plan-tech-group > summary span { margin-left: auto; color: #6f6a5e; font-size: 8px; }
  .plan-tech-group-body { padding-bottom: 3px; }
  .plan-tech-pick { display: grid; grid-template-columns: 22px minmax(90px, 1fr) auto; gap: 4px 6px; width: 100%; padding: 7px 9px; border: 0; border-bottom: 1px solid rgba(216,181,106,.1); background: transparent; color: #cfc7b3; text-align: left; font: inherit; cursor: pointer; }
  .plan-tech-pick:hover:not(:disabled) { background: rgba(216,181,106,.08); color: #fff1c8; }
  .plan-tech-pick:disabled { opacity: .42; cursor: default; }
  .plan-tech-pick.level-2 { padding-left: 22px; }
  .plan-tech-pick.level-3 { padding-left: 38px; }
  .plan-tech-pick.level-4 { padding-left: 54px; }
  .plan-tech-pick.level-2 .plan-tech-lv,
  .plan-tech-pick.level-2 .plan-tech-pick-name,
  .plan-tech-pick.level-2 .plan-tech-pick-state { padding-left: 12px; }
  .plan-tech-pick.level-3 .plan-tech-lv,
  .plan-tech-pick.level-3 .plan-tech-pick-name,
  .plan-tech-pick.level-3 .plan-tech-pick-state { padding-left: 24px; }
  .plan-tech-pick.level-4 .plan-tech-lv,
  .plan-tech-pick.level-4 .plan-tech-pick-name,
  .plan-tech-pick.level-4 .plan-tech-pick-state { padding-left: 36px; }
  .plan-tech-lv { color: var(--gold, #d8b56a); font: 10px/1.4 var(--mono, Consolas, monospace); }
  .plan-tech-pick-name { font-size: 11px; }
  .plan-tech-pick-meta { color: #817d70; font-size: 9px; white-space: nowrap; }
  .plan-tech-pick-state { grid-column: 2 / 4; color: #c99b63; font-size: 9px; }
  @media (max-width: 980px) { .plan-tech-row { grid-template-columns: 18px minmax(120px, 1fr) minmax(220px, 300px); } .plan-tech-state { grid-column: 2 / 3; text-align: left; } .plan-tech-actions { grid-column: 3 / 4; } }
  .plan-selection-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin: 8px 12px 0; padding: 7px 9px; border: 1px solid rgba(216,181,106,.28); background: rgba(216,181,106,.06); color: #d9d0bb; font-size: 10px; }
  .plan-selection-bar select { width: auto; min-width: 190px; max-width: 300px; background: #101611; border: 1px solid rgba(216,181,106,.24); color: #ddd5c4; padding: 4px 7px; font: inherit; font-size: 10px; }
  .plan-selection-bar button { flex: 0 0 auto; background: #101611; border: 1px solid rgba(216,181,106,.24); color: #ddd5c4; padding: 4px 9px; font: inherit; font-size: 10px; cursor: pointer; }
  .plan-selection-bar button:first-of-type { border-color: rgba(141,183,112,.45); color: #b9d9a4; }
  .plan-board-flex { display: flex; align-items: flex-start; }
  .plan-board-flex .plan-scroll { flex: 1 1 auto; min-width: 0; }
  .plan-alloc-tags { position: relative; flex: 0 0 78px; width: 78px; min-height: 160px; border-left: 1px solid rgba(216,181,106,.16); background: #0d120d; }
  .plan-alloc-tags-head { padding: 8px 6px; color: var(--gold, #d8b56a); font-size: 9px; letter-spacing: .04em; border-bottom: 1px solid rgba(216,181,106,.12); }
  .plan-alloc-tag { position: absolute; left: 5px; right: 5px; transform: translateY(-50%); padding: 3px 4px; border: 1px solid rgba(216,181,106,.32); background: #151b13; color: #e3d3b1; font: 10px/1.3 var(--mono, Consolas, monospace); text-align: left; cursor: pointer; border-radius: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .plan-alloc-tag:hover { border-color: #f0d28c; color: #fff1c8; background: #242416; }
  .plan-alloc-tag b { color: var(--gold, #d8b56a); font-weight: 500; }
  .plan-alloc-empty { padding: 9px 6px; color: #6f6a5e; font-size: 9px; line-height: 1.5; }
  .plan-alloc-overlay { position: fixed; inset: 0; z-index: 500; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,.62); padding: 18px; }
  .plan-alloc-overlay[hidden] { display: none !important; }
  .plan-alloc-dialog { width: min(940px, 100%); max-height: min(88vh, 860px); overflow: auto; background: #111811; border: 1px solid rgba(216,181,106,.4); box-shadow: 0 18px 60px rgba(0,0,0,.7); padding: 16px 18px; color: #d9d2c2; }
  .plan-alloc-dialog h3 { margin: 0 0 4px; color: var(--gold, #d8b56a); font-size: 15px; font-weight: 500; letter-spacing: .04em; }
  .plan-alloc-sub { color: #817d70; font-size: 10px; line-height: 1.6; margin-bottom: 10px; }
  .plan-alloc-snapshot { display: block; padding: 8px 9px; margin-bottom: 10px; border: 1px solid rgba(216,181,106,.13); background: rgba(255,255,255,.02); color: #9f9b8d; font-size: 10px; }
  .plan-alloc-snapshot b { color: #ddd2b9; font-weight: 500; }
  .alloc-snap-title { margin-bottom: 7px; color: #d8b56a; }
  .alloc-snap-scroll { overflow-x: auto; overflow-y: hidden; border: 1px solid rgba(216,181,106,.1); }
  .alloc-snap-board { position: relative; min-width: 1040px; }
  .alloc-snap-board .plan-head { position: relative; }
  .alloc-snap-board .plan-row { position: relative; left: auto; right: auto; top: 0 !important; height: auto !important; }
  .alloc-snap-hint { margin-top: 6px; color: #8e8879; }
  .alloc-snap-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 6px; }
  .alloc-snap-col { min-height: 52px; padding: 5px; border: 1px solid rgba(216,181,106,.13); background: rgba(0,0,0,.14); cursor: pointer; }
  .alloc-snap-col:hover, .alloc-snap-col.selected { border-color: rgba(216,181,106,.55); background: rgba(216,181,106,.06); }
  .alloc-snap-label { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #b9ad94; margin-bottom: 4px; font-size: 10px; }
  .alloc-snap-icons { display: flex; flex-wrap: wrap; gap: 2px; min-height: 16px; }
  .alloc-snap-person { width: 15px; height: 15px; border: 1px solid rgba(0,0,0,.35); background: var(--ac); color: #f3ead7; font-size: 8px; line-height: 13px; text-align: center; padding: 0; cursor: pointer; }
  .alloc-snap-person.selected { outline: 1px solid #f5d58a; }
  .alloc-snap-empty { color: #5f675d; }
  @media (max-width: 720px) { .alloc-snap-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
  .plan-alloc-rows { display: grid; gap: 6px; }
  .plan-alloc-row { display: grid; grid-template-columns: 1fr 18px 1fr 66px 26px; gap: 6px; align-items: center; }
  .plan-alloc-row select, .plan-alloc-row input { width: 100%; box-sizing: border-box; background: #0d130e; border: 1px solid rgba(216,181,106,.2); color: #ddd5c4; padding: 5px 6px; font: inherit; font-size: 10px; }
  .plan-alloc-row .plan-alloc-arrow { color: #8d8068; text-align: center; font-size: 11px; }
  .plan-alloc-row .plan-alloc-del { height: 25px; border: 1px solid rgba(216,181,106,.18); background: transparent; color: #b77a62; cursor: pointer; }
  .plan-alloc-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 12px; padding-top: 10px; border-top: 1px solid rgba(216,181,106,.12); }
  .plan-alloc-add { border: 1px dashed rgba(216,181,106,.4); background: transparent; color: #d8b56a; padding: 5px 9px; font-size: 10px; cursor: pointer; }
  .plan-alloc-actions .plan-alloc-spacer { flex: 1; }
  .plan-alloc-save, .plan-alloc-cancel { padding: 6px 14px; border: 1px solid rgba(141,183,112,.45); background: rgba(141,183,112,.08); color: #b9d9a4; font: inherit; font-size: 10px; cursor: pointer; }
  .plan-alloc-cancel { border-color: rgba(216,181,106,.22); background: transparent; color: #b8ae99; }
  .plan-alloc-empty-rows { color: #817d70; font-size: 10px; padding: 5px 0; }
  @media (max-width: 1120px) { .plan-build-row { grid-template-columns: 1fr 1fr 86px 94px 90px; } }
  @media (max-width: 780px) { .plan-build-row { grid-template-columns: 1fr 1fr; } .plan-build-status { grid-column: 1 / -1; } .plan-selection-bar { align-items: stretch; } }
  .plan-curve { padding: 8px 12px 10px; overflow: hidden; }
  .plan-curve svg { width: 100%; height: auto; display: block; }
  .plan-gridline { stroke: rgba(216,181,106,.10); stroke-width: 0.7; }
  .plan-gridline.v { stroke: rgba(216,181,106,.06); }
  .plan-axis { fill: #777267; font-size: 8px; font-family: var(--mono, Consolas, monospace); }
  .plan-curve-head { stroke: #f0d28c; stroke-width: 1; stroke-dasharray: 3 3; }
  .plan-curve-hover { stroke: rgba(216,181,106,.45); stroke-width: 1; stroke-dasharray: 3 4; opacity: 0; }
  .plan-age-curve-band { fill: rgba(216,181,106,.10); stroke: rgba(216,181,106,.35); stroke-width: .8; }
  .plan-age-curve-label { fill: #e8c97a; font-size: 8px; font-family: var(--mono, Consolas, monospace); pointer-events: none; }
  .plan-age-curve-marker { cursor: pointer; pointer-events: all; }
  .plan-age-curve-marker line { stroke: #d8b56a; stroke-width: 1.2; stroke-dasharray: 4 3; }
  .plan-age-curve-marker rect { fill: #1b1609; stroke: rgba(216,181,106,.8); stroke-width: 1; }
  .plan-age-curve-marker text { fill: #f1d48a; font-size: 8px; font-family: var(--mono, Consolas, monospace); }
  .plan-age-curve-marker:hover rect { fill: #2b2410; stroke: #fff1c8; }
  .plan-curve-tip { position: fixed; z-index: 300; padding: 5px 8px; border: 1px solid rgba(216,181,106,.25); background: #111a17; color: #d9d2bd; font-size: 10px; pointer-events: none; white-space: nowrap; }
  .plan-curve-tip[hidden] { display: none !important; }
  .plan-curve-legend { display: flex; align-items: center; gap: 13px; flex-wrap: wrap; color: var(--muted, #9f9b8d); font-size: 9px; margin: 3px 0 0 4px; }
  .plan-curve-legend i { display: inline-block; width: 7px; height: 7px; margin-right: 4px; border-radius: 50%; }
  .plan-curve-legend .plan-muted { margin-left: auto; }
  .plan-warn-card { padding-bottom: 8px; }
  .plan-warn { padding: 5px 12px; color: #cfa18d; font-size: 10px; display: flex; gap: 8px; }
  .plan-warn b { color: #e0ab91; font-family: var(--mono, Consolas, monospace); font-weight: 500; min-width: 35px; }
  .plan-warn.idle { color: #c9c2b5; background: rgba(120, 100, 90, .12); border-left: 2px solid #9c8d7b; }
  .plan-warn.idle b { color: #d6c9b5; }
  .plan-ok { padding: 8px 12px; color: #8fae83; font-size: 10px; }
  .plan-plus-menu { position: fixed; z-index: 700; background: #151a12; border: 1px solid rgba(216,181,106,.45); box-shadow: 0 8px 24px rgba(0,0,0,.55); padding: 3px; min-width: 108px; }
  .plan-plus-menu.plan-picker-menu { width: min(330px, calc(100vw - 16px)); box-sizing: border-box; }
  .plan-plus-scroll { max-height: min(460px, calc(100vh - 90px)); overflow-y: auto; overscroll-behavior: contain; }
  .plan-plus-group { padding: 4px 0 2px; }
  .plan-plus-group-head { display: flex; align-items: center; gap: 6px; padding: 5px 7px 3px; color: #9d8b65; font-size: 9px; letter-spacing: .06em; border-top: 1px solid rgba(216,181,106,.1); }
  .plan-plus-group:first-child .plan-plus-group-head { border-top: 0; }
  .plan-plus-group-head i { font-style: normal; color: #6f6a5e; font-size: 8px; }
  .plan-plus-option { display: flex !important; align-items: baseline; gap: 6px; flex-wrap: wrap; line-height: 1.35; }
  .plan-plus-option b { color: #e6d9bd; font-weight: 500; font-size: 11px; }
  .plan-plus-option span { color: #8e8778; font-size: 9px; }
  .plan-plus-option em { margin-left: auto; color: #b9a67b; font-style: normal; font-size: 9px; white-space: nowrap; }
  .plan-plus-option .plan-build-tags { margin-left: 0; }
  .plan-plus-option:disabled { opacity: .58; cursor: not-allowed; }
  .plan-plus-option:disabled:hover { background: transparent; color: #d8cfbc; }
  .plan-plus-option .plan-option-hint { flex-basis: 100%; color: #a68162; font-size: 8px; }
  .plan-plus-head { color: var(--dim, #817d70); font-size: 9px; padding: 4px 6px; border-bottom: 1px solid rgba(216,181,106,.15); }
  .plan-plus-menu button { display: block; width: 100%; text-align: left; border: 0; background: transparent; color: #d8cfbc; font-size: 11px; padding: 6px 8px; cursor: pointer; }
  .plan-plus-menu button:hover { background: rgba(216,181,106,.14); color: #fff0c8; }
  .plan-plus-menu button[data-choice="stop"] { color: #c69682; }
  .plan-plus-sub { position: relative; }
  .plan-plus-sub > button { display: flex !important; align-items: center; justify-content: space-between; gap: 10px; }
  .plan-plus-sub > button::after { content: "›"; color: #b9a67b; font-size: 13px; line-height: 1; margin-left: auto; }
  .plan-plus-sub.open > button { background: rgba(216,181,106,.12); color: #fff0c8; }
  .plan-plus-submenu { display: none; position: absolute; left: calc(100% - 2px); top: -3px; z-index: 720; min-width: 190px; max-width: min(340px, calc(100vw - 24px)); max-height: min(72vh, 560px); overflow-y: auto; background: #151a12; border: 1px solid rgba(216,181,106,.45); box-shadow: 8px 8px 24px rgba(0,0,0,.55); padding: 3px; }
  .plan-plus-sub.open > .plan-plus-submenu { display: block; }
  .plan-plus-sub.flip > .plan-plus-submenu { left: auto; right: calc(100% - 2px); }
  .plan-plus-sub.up > .plan-plus-submenu { top: auto; bottom: -3px; }
  .plan-plus-submenu .plan-tech-pick { width: 100%; }
  .plan-plus-menu button.plan-tech-pick { display: grid; grid-template-columns: 22px minmax(100px, 1fr) auto; gap: 4px 8px; padding: 7px 9px; border-bottom: 1px solid rgba(216,181,106,.1); }
  .plan-plus-menu button.plan-tech-pick:hover:not(:disabled) { background: rgba(216,181,106,.10); }
  .plan-plus-submenu.plan-tctech-submenu { min-width: 320px; }
  .plan-plus-submenu.plan-tctech-submenu .plan-tech-pick-state { grid-column: 2 / 4; }
  .plan-plus-sub-count { color: #817d70; font-size: 9px; margin-left: 4px; }
  .plan-plus-count { display: flex; align-items: center; gap: 5px; padding: 5px 6px; color: #cfc5ae; font-size: 10px; border-bottom: 1px solid rgba(216,181,106,.15); }
  .plan-plus-count input { width: 48px; background: #0f120d; color: #fff0c8; border: 1px solid rgba(216,181,106,.35); border-radius: 3px; padding: 3px 4px; font: inherit; }
  .plan-plus-tabs { display: flex; gap: 2px; padding: 3px; border-bottom: 1px solid rgba(216,181,106,.2); }
  .plan-plus-tabs button { flex: 1; width: auto; text-align: center; border: 1px solid transparent; border-radius: 2px; color: #9c9687; font-size: 10px; padding: 5px 4px; }
  .plan-plus-tabs button.active { background: rgba(216,181,106,.14); border-color: rgba(216,181,106,.32); color: #f0dca8; }
  .plan-plus-tabs button i { font-style: normal; opacity: .65; font-size: 9px; margin-left: 2px; }
  .plan-plus-body { max-height: 250px; overflow-y: auto; }
  .plan-plus-empty { padding: 12px 8px; color: #817d70; font-size: 10px; line-height: 1.5; }
  .plan-idle-active { padding: 7px 8px; border-bottom: 1px solid rgba(216,181,106,.12); }
  .plan-idle-active-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: #e9dcc0; font-size: 11px; }
  .plan-idle-active-head span { color: #c5a466; font-family: var(--mono, Consolas, monospace); font-size: 10px; }
  .plan-idle-meta { margin-top: 3px; color: #8f897b; font-size: 9px; line-height: 1.45; }
  .plan-idle-actions { display: flex; gap: 4px; margin-top: 5px; }
  .plan-idle-actions button { flex: 1; width: auto; text-align: center; border: 1px solid rgba(216,181,106,.28); border-radius: 2px; background: rgba(216,181,106,.07); color: #d8cfbc; font-size: 9px; padding: 4px 5px; }
  .plan-idle-actions button:hover { background: rgba(216,181,106,.16); color: #fff0c8; }
  .plan-idle-actions button[data-active-cancel] { border-color: rgba(194,116,93,.4); color: #d1a08f; }
  @media (max-width: 1120px) {
    .plan-settings-grid { grid-template-columns: repeat(4, minmax(86px, 1fr)); }
    .plan-summary { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  }
  @media (max-width: 780px) {
    .plan-page { padding-left: 16px; padding-right: 16px; }
    .plan-toolbar { align-items: flex-start; flex-direction: column; gap: 10px; }
    .plan-actions { justify-content: flex-start; }
    .plan-settings-grid { grid-template-columns: repeat(2, minmax(86px, 1fr)); }
    .plan-summary { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .plan-card-head { align-items: flex-start; flex-direction: column; }
    .plan-food-target { justify-content: flex-start; }
    .plan-scroll { margin-right: -1px; }
    .plan-scroll-hint { display: block; }
    .plan-alloc-tags { flex-basis: 64px; width: 64px; }
    .plan-alloc-row { grid-template-columns: 1fr 14px 1fr 54px 24px; }
    .plan-alloc-dialog { padding: 12px; }
  }
  `;

  function injectCss() {
    if (document.getElementById('planStyles')) return;
    const style = document.createElement('style');
    style.id = 'planStyles';
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  function clamp(n, min, max) {
    n = Number(n);
    if (!isFinite(n)) return min;
    return Math.min(max, Math.max(min, n));
  }

  function fmt(n, digits = 0) {
    const v = Number(n) || 0;
    if (digits) return v.toFixed(digits).replace(/\.0+$/, '');
    return String(Math.round(v));
  }

  function fmtTime(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  function parseClockText(value) {
    const text = String(value == null ? '' : value).trim();
    if (!text) return 0;
    if (text.includes(':')) {
      const parts = text.split(':');
      const min = Math.max(0, Math.round(Number(parts[0]) || 0));
      const sec = Math.max(0, Math.min(59, Math.round(Number(parts[1]) || 0)));
      return Math.min(7200, min * 60 + sec);
    }
    return Math.max(0, Math.min(7200, Math.round(Number(text) || 0)));
  }

  function snap5(sec) {
    return Math.max(0, Math.round(Number(sec) / 5) * 5);
  }

  function niceCeil(v, step) {
    return Math.ceil(v / step) * step;
  }

  function toast(message) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  function poolName(id) {
    return T.POOL_DEFS[id] ? T.POOL_DEFS[id].name : id;
  }

  function poolShort(id) {
    return T.POOL_DEFS[id] ? T.POOL_DEFS[id].short : id;
  }

  function poolColor(id) {
    return T.POOL_DEFS[id] ? T.POOL_DEFS[id].color : '#9aa9b2';
  }

  function normalizeFoodTarget(id) {
    if (id === 'sheep' || id === 'hunt' || id === 'deer' || id === 'boar') return 'meat';
    return FOOD_ORDER.includes(id) ? id : 'meat';
  }

  function activeFoodPool() {
    const available = T.availablePools(ui.input);
    let target = normalizeFoodTarget(ui.foodTarget);
    if (available.includes(target)) return target;
    const chosen = $('#planFoodTarget') ? normalizeFoodTarget($('#planFoodTarget').value) : '';
    if (chosen && available.includes(chosen)) return chosen;
    if (available.includes(ui.input.birthPool)) return ui.input.birthPool;
    return 'farm';
  }

  function defaultInput() {
    const input = T.createTimeline({
      horizonMinutes: 45,
      viewMinutes: 10,
      startVillagers: 3,
      startFood: 200,
      startWood: 200,
      startGold: 100,
      startStone: 200,
      houseCap: 5,
      efficiency: 0.90,
      farmTech: 'none',
      ageMode: 'actual',
      startPool: 'meat',
      birthPool: 'meat',
      autoTrain: true,
      autoHouse: true,
      farmReseed: true,
      stopAtPop: 3,
      trainingHoldUntil: 0,
      stopTrainingAt: null,
      // 起始 3 村先造房屋；4 村起全采肉，之后补到 6 肉 / 3 木。
      birthTargets: { 1: 'meat', 2: 'meat', 3: 'meat', 4: 'wood', 5: 'wood', 6: 'wood' },
      manualBirths: [
        { time: 25, target: 'meat', inherit: false },
        { time: 50, target: 'meat', inherit: false },
        { time: 75, target: 'meat', inherit: false },
        { time: 100, target: 'wood', inherit: false },
        { time: 125, target: 'wood', inherit: false },
        { time: 150, target: 'wood', inherit: false }
      ],
      moves: []
    });
    input.builds = mergeBuildDefs(input.builds);
    return input;
  }

  function fresh() {
    return {
      input: defaultInput(),
      autoStop: 9,
      stopped: false,
      moveRows: [],
      boardEnd: 175,
      playhead: 0,
      foodTarget: 'meat',
      autoCancel: {}
    };
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return fresh();
      const saved = JSON.parse(raw);
      if (!saved || !saved.input) return fresh();
      const rawInput = { ...saved.input };
      const oldBuilds = Array.isArray(saved.input.builds) ? saved.input.builds : [];
      const buildList = oldBuilds.map(old => {
        const def = T.DEFAULT_BUILDS.find(x => x.id === old.id) || {};
        return { ...def, ...old, cost: { ...(def.cost || {}), ...(old.cost || {}) }, requires: [...(old.requires || def.requires || [])] };
      });
      T.DEFAULT_BUILDS.forEach(def => {
        if (!buildList.some(x => x.id === def.id)) {
          buildList.push({ ...def, cost: { ...def.cost }, requires: [...(def.requires || [])] });
        }
      });
      rawInput.builds = buildList;
      const input = T.createTimeline(rawInput);
      input.builds = mergeBuildDefs(input.builds);
      // v5 保存的是“自动出农”状态；v6 把出生档案全部改成可增删的手动/继承槽。
      if (!Array.isArray(saved.input.manualBirths) || !saved.input.manualBirths.length) {
        input.manualBirths = defaultInput().manualBirths;
        input.stopAtPop = input.startVillagers;
      }
      return {
        input,
        autoStop: Math.max(input.startVillagers, Math.round(saved.autoStop || 9)),
        stopped: !!saved.stopped,
        moveRows: Array.isArray(saved.moveRows) ? saved.moveRows.map(t => Math.round(clamp(t, 0, 3600))) : [],
        boardEnd: Math.max(25, Math.round(saved.boardEnd || 175)),
        playhead: Math.max(0, Math.round(saved.playhead || 0)),
        foodTarget: normalizeFoodTarget(saved.foodTarget),
        autoCancel: saved.autoCancel && typeof saved.autoCancel === 'object' ? { ...saved.autoCancel } : {}
      };
    } catch (err) {
      return fresh();
    }
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        input: ui.input,
        autoStop: ui.autoStop,
        stopped: ui.stopped,
        moveRows: ui.moveRows,
        boardEnd: ui.boardEnd,
        playhead: playhead,
        foodTarget: ui.foodTarget,
        autoCancel: ui.autoCancel || {}
      }));
    } catch (err) { /* ignore quota */ }
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 80);
  }

  function ensureAutoDefs() {
    ui.input.builds = mergeBuildDefs(ui.input.builds);
    ui.autoCancel = ui.autoCancel || {};
    const house = (ui.input.builds || []).find(b => b.id === 'houseAuto');
    if (house) {
      house.enabled = !ui.autoCancel.house;
      house.visible = false;
      house.auto = true;
      house.start = 0;
      house.trigger = 'time';
      if (!Number.isFinite(house.count) || house.count <= 0) house.count = 3;
      house.from = 'meat';
      house.returnTarget = 'source';
    }
    Object.values(AUTO_BUILD_MAP).forEach(({ id, source }) => {
      const b = (ui.input.builds || []).find(x => x.id === id);
      if (!b) return;
      b.auto = true;
      b.visible = false;
      b.enabled = false;
      b.start = 0;
      b.trigger = 'time';
      b.count = 0;
      b.from = source;
      b.returnTarget = 'source';
      b.tcLocked = false;
    });
  }

  function assignmentEntries(base, pool) {
    const entries = [];
    (base.births || []).forEach(b => {
      if (b.targetPool === pool || b.pool === pool) {
        entries.push({ t: Math.round(b.t), tc: true });
      }
    });
    (ui.input.moves || []).forEach(m => {
      if (!m.autoBuild && m.to === pool) {
        entries.push({ t: Math.round(m.t), tc: false });
      }
    });
    return entries
      .sort((a, b) => a.t - b.t || (b.tc - a.tc))
      .filter((e, i, arr) => i === 0 || e.t !== arr[i - 1].t);
  }

  // 系统自动建造：如果该资源池当前无人，则第一个被派过去的村民
  // （包括 TC 新生产的村民）强制成为建造者；资源不足时计划等待，
  // 不把这个人放回去采资源。若池中本来有人，则沿用首个分配时刻并按资源顺延。
  function rebuildAutoBuilds() {
    ensureAutoDefs();
    let base = T.simulateTimeline(ui.input);
    Object.keys(AUTO_BUILD_MAP).forEach(key => {
      const spec = AUTO_BUILD_MAP[key];
      if (ui.autoCancel[key]) return;
      const b = (ui.input.builds || []).find(x => x.id === spec.id);
      if (!b || b.paused) return;
      const entries = assignmentEntries(base, spec.source);
      if (!entries.length) return;
      let chosen = null;
      for (const e of entries) {
        const before = T.frameAt(base, Math.max(0, e.t - 1)).pools[spec.source] || 0;
        if (before <= 0) { chosen = e; break; }
      }
      if (!chosen) {
        chosen = entries.find(e => {
          const f = T.frameAt(base, e.t);
          return (f.stock.wood || 0) + 1e-9 >= (b.cost && b.cost.wood || 0);
        });
      }
      if (!chosen) return;
      b.enabled = true;
      b.start = chosen.t;
      b.trigger = 'time';
      b.count = 1;
      b.qty = 1;
      b.from = spec.source;
      b.returnTarget = 'source';
      b.tcLocked = !!chosen.tc;
      base = T.simulateTimeline(ui.input);
    });
  }

  function simulate() {
    // 延长仿真窗口，保证画面上的行都有数据。
    const needMinutes = Math.max(30, Math.ceil(Math.max(ui.boardEnd || 0, 300) / 60));
    if (ui.input.horizonMinutes < needMinutes) ui.input.horizonMinutes = needMinutes;
    // 出生档案由 UI 的 manualBirths 管理；保留 autoTrain 通道以执行手动槽，
    // 把 stopAtPop 压到起始人口，避免引擎再自动补农。
    ui.input.autoTrain = true;
    ui.input.autoHouse = false;
    ui.input.stopAtPop = ui.input.startVillagers;
    ui.autoCancel = ui.autoCancel || {};
    ui.input.autoHouseResource = !ui.autoCancel.house;
    rebuildAutoBuilds();
    result = T.simulateTimeline(ui.input);
    const ageEvs = (result.events || []).filter(e => e.kind === 'age_start');
    ageEvs.forEach(ev => {
      if (ev.end + 25 > ui.boardEnd) ui.boardEnd = ev.end + 25;
    });
    rows = buildRows();
    ageEarliest = null;
    ageEarliestAge = null;
    const nextAge = T.NEXT_AGE && T.NEXT_AGE[result.age];
    const nextDef = nextAge && T.AGE_DEFS && T.AGE_DEFS[nextAge];
    if (nextAge && nextDef && !pendingAgePlan()) {
      // 不把“同一秒有手动出生槽”算作不可点：玩家可以手动让路，
      // 引擎会在该 tick 让给手动出生，下一 tick 再开始升时代。
      const hit = result.frames.find(f =>
        f.age === result.age && !f.training && !f.ageTask && !f.tcTechTask && f.agePrereqMet &&
        canAffordFrame(f, nextDef.cost)
      );
      if (hit) {
        ageEarliest = hit.t;
        ageEarliestAge = nextAge;
      }
    }
  }

  function canAffordFrame(frame, cost) {
    return ['food', 'wood', 'gold', 'stone'].every(k => (frame.stock[k] || 0) + 1e-9 >= (cost[k] || 0));
  }

  function tcTechCostMap(cost) {
    const keys = T.TECH_COST_KEYS || { f: 'food', w: 'wood', g: 'gold', s: 'stone' };
    const out = {};
    Object.entries(cost || {}).forEach(([k, v]) => { out[keys[k] || k] = v; });
    return out;
  }

  function tcTechReadyAt(frame, id) {
    const def = T.TC_TECHS && T.TC_TECHS[id];
    if (!def) return { ok: false, label: '不可用' };
    if (frame.tcTechs && frame.tcTechs[id]) return { ok: false, label: '已完成' };
    const ageOk = !def.age || def.age === 'dark' || (T.AGE_RANK[frame.age] || 1) >= (T.AGE_RANK[def.age] || 1);
    const missing = (def.requires || []).filter(req =>
      !(frame.tcTechs && frame.tcTechs[req]) && !(req === 'wheelbarrow' && frame.techs && frame.techs.wb)
    );
    const reasons = [];
    if (!ageOk) reasons.push(`需${AGE_LABELS[def.age] || def.age}时代`);
    if (missing.length) reasons.push(`需先研究${missing.map(req => (T.TC_TECHS[req] || {}).name || req).join('、')}`);
    if (reasons.length) return { ok: false, label: reasons.join(' · ') };
    if (frame.tcTechTask) return { ok: false, label: 'TC 研究中' };
    if (!canAffordFrame(frame, tcTechCostMap(def.cost))) return { ok: false, label: '资源不足' };
    return { ok: true, label: '可排' };
  }

  function ageCostText(age) {
    const def = T.AGE_DEFS && T.AGE_DEFS[age];
    if (!def || !def.cost) return '';
    const names = { food: '食物', wood: '木材', gold: '黄金', stone: '石头' };
    return ['food', 'wood', 'gold', 'stone']
      .filter(k => def.cost[k])
      .map(k => `${def.cost[k]} ${names[k]}`)
      .join(' + ');
  }

  function ageStartEvents() {
    if (!result) return [];
    return (result.events || []).filter(e => e.kind === 'age_start');
  }

  function ageStartEvent(age) {
    const list = ageStartEvents();
    return (age ? list.find(e => e.age === age) : list[0]) || null;
  }

  function ageWindows() {
    const list = ageStartEvents().map(e => ({
      age: e.age, start: e.start, end: e.end, waiting: false, event: e
    }));
    const pending = pendingAgePlan();
    if (pending && !list.some(w => w.age === pending.age)) list.push(pending);
    return list.sort((a, b) => a.start - b.start);
  }

  // 已经设了目标、但引擎还在等资源/TC：保留开始行，让玩家能在原行取消。
  function pendingAgePlan() {
    if (!result || !ui.input || ui.input.ageMode !== 'actual') return null;
    const age = T.NEXT_AGE && T.NEXT_AGE[result.age];
    const def = age && T.AGE_DEFS && T.AGE_DEFS[age];
    const target = age && ui.input.ages && ui.input.ages[age];
    if (!age || !def || target == null) return null;
    if (ageStartEvents().some(e => e.age === age)) return null;
    return { age, start: Math.max(0, Math.round(target - def.time)), end: Math.round(target), waiting: true };
  }

  function tcTechStartEvents() {
    if (!result) return [];
    return (result.events || []).filter(e => e.kind === 'tc_tech_start');
  }

  function tcTechWindows() {
    if (!result || !ui.input) return [];
    const started = new Set();
    const windows = tcTechStartEvents().map(ev => {
      started.add(ev.tech);
      return {
        id: ev.tech,
        name: ev.name,
        start: ev.start,
        end: ev.end,
        waiting: false,
        lateBy: ev.late_by || 0,
        event: ev
      };
    });
    (ui.input.tcTechPlan || []).forEach(item => {
      if (started.has(item.id) || result.tcTechs[item.id]) return;
      const st = result.tcTechStates && result.tcTechStates[item.id];
      if (st && st.status === 'rejected') return;
      const def = T.TC_TECHS && T.TC_TECHS[item.id];
      if (!def) return;
      windows.push({
        id: item.id,
        name: def.name,
        start: item.at,
        end: item.at + def.time,
        waiting: true,
        lateBy: 0,
        event: null
      });
    });
    return windows.sort((a, b) => a.start - b.start).slice(0, 8);
  }

  function tcTechWindowAt(t) {
    return tcTechWindows().find(w => t > w.start && t < w.end) || null;
  }

  function tcTechRowLabel(row) {
    if (row.tcTechStart) {
      const w = row.tcTechStart;
      return `<span class="plan-tc-small">🏛 研究${w.name} · ${w.waiting ? '等待资源/TC' : '占 TC'}</span>`;
    }
    if (row.tcTechEnd) {
      return `<span class="plan-tc-small">完成${row.tcTechEnd.name}</span>`;
    }
    return '';
  }

  function viewEnd() {
    return Math.max(
      60,
      ui.boardEnd || 0,
      rows.length ? rows[rows.length - 1].time + 25 : 0,
      // 候选 🏰 只在播放头前方 1 分钟内显示；隐藏时不要把画布拉到几公里外。
      ageMarkerVisible() ? ageEarliest + 30 : 0,
      ...ageWindows().map(w => w.end + 30),
      ...tcTechWindows().map(w => w.end + 30)
    );
  }

  // 只在播放头前方 1 分钟内提示“最早可升封建”，避免远处节点干扰阅读。
  function ageMarkerVisible() {
    return ageEarliest != null &&
      ageEarliest >= playhead &&
      ageEarliest <= playhead + 60;
  }

  function updateAgeMarkerVisibility() {
    const visible = ageMarkerVisible();
    $$('.plan-age-marker').forEach(el => { el.style.display = visible ? '' : 'none'; });
    $$('.plan-age-curve-marker').forEach(el => { el.style.display = visible ? '' : 'none'; });
  }

  function scheduleAgeAt(start, age) {
    const targetAge = age || (result && T.NEXT_AGE[result.age]);
    const def = targetAge && T.AGE_DEFS && T.AGE_DEFS[targetAge];
    if (!targetAge || !def) {
      toast('已经到达最高时代，无法继续升级');
      return;
    }
    if (result && T.NEXT_AGE[result.age] !== targetAge) {
      toast(`需先升${AGE_LABELS[T.NEXT_AGE[result.age]] || T.NEXT_AGE[result.age]}时代`);
      return;
    }
    const t = Math.max(0, Math.round(Number(start) || 0));
    ui.input.ageMode = 'actual';
    ui.input.ages = ui.input.ages || { feudal: null, castle: null, imperial: null };
    ui.input.ages[targetAge] = t + def.time;
    ui.boardEnd = Math.max(ui.boardEnd || 25, t + def.time + 25);
    simulate();
    renderAll();
    save();
    toast(`已安排 ${fmtTime(t)} 开始升${AGE_LABELS[targetAge]}时代，目标 ${fmtTime(t + def.time)} 完成`);
  }

  function clearAgePlan(age) {
    const targetAge = age || (result && T.NEXT_AGE[result.age]) || 'feudal';
    if (!AGE_LABELS[targetAge]) return;
    ui.input.ages = ui.input.ages || { feudal: null, castle: null, imperial: null };
    const rank = T.AGE_RANK[targetAge] || 1;
    AGE_ORDER.forEach(a => {
      if ((T.AGE_RANK[a] || 1) >= rank) ui.input.ages[a] = null;
    });
    if (!AGE_ORDER.some(a => ui.input.ages[a] != null)) ui.input.ageMode = 'assume';
    simulate();
    renderAll();
    save();
    toast(`已取消升${AGE_LABELS[targetAge]}时代`);
  }

  function scheduleTcTechAt(start, id) {
    const def = T.TC_TECHS && T.TC_TECHS[id];
    if (!def) return;
    if (result && result.tcTechs && result.tcTechs[id]) {
      toast(`${def.name}已经研究完成`);
      return;
    }
    if ((ui.input.tcTechPlan || []).some(item => item.id === id)) {
      toast(`${def.name}已经在计划中`);
      return;
    }
    const t = Math.max(0, Math.round(Number(start) || 0));
    const ready = tcTechReadyAt(T.frameAt(result, t), id);
    if (!ready.ok) {
      toast(`${def.name}不能排入：${ready.label}`);
      return;
    }
    ui.input.tcTechPlan = (ui.input.tcTechPlan || []).concat({ id, at: t })
      .sort((a, b) => a.at - b.at);
    ui.boardEnd = Math.max(ui.boardEnd || 25, t + def.time + 25);
    simulate();
    renderAll();
    save();
    toast(`已安排 ${fmtTime(t)} 研究${def.name}，${def.time} 秒完成`);
  }

  function cancelTcTech(id) {
    const def = T.TC_TECHS && T.TC_TECHS[id];
    ui.input.tcTechPlan = (ui.input.tcTechPlan || []).filter(item => item.id !== id);
    simulate();
    renderAll();
    save();
    toast(def ? `已取消${def.name}研究计划` : '已取消 TC 科技研究计划');
  }

  function openTcTechMenu(time, id, anchor) {
    closePlusMenu();
    const def = T.TC_TECHS && T.TC_TECHS[id];
    if (!def) return;
    const ev = (result.events || []).find(e => e.kind === 'tc_tech_start' && e.tech === id);
    const task = result.tcTechTask && result.tcTechTask.id === id ? result.tcTechTask : null;
    const plan = (ui.input.tcTechPlan || []).find(item => item.id === id);
    const st = result.tcTechStates && result.tcTechStates[id];
    const menu = document.createElement('div');
    menu.className = 'plan-plus-menu';
    menu.id = 'planPlusMenu';
    menu.style.minWidth = '230px';
    const inProgress = task || (ev && time >= ev.start && time < ev.end);
    const when = inProgress
      ? `${fmtTime(task ? task.start : ev.start)}–${fmtTime(task ? task.end : ev.end)} · 研究中，不可取消`
      : ev
        ? `${fmtTime(ev.start)}–${fmtTime(ev.end)} · 已完成`
        : plan
          ? `${fmtTime(plan.at)} 开始 · ${st && st.status === 'rejected' ? '已拒绝' : '等待资源/TC'}`
          : '未在计划中';
    menu.innerHTML = `<div class="plan-plus-head">🏛 ${def.name}</div>
      <div class="plan-plus-group"><div class="plan-plus-group-head">${when}</div>
        <div class="plan-muted" style="padding:2px 8px 6px">${techCostLabel(Object.fromEntries(Object.entries(def.cost).map(([k, v]) => [({ f: 'food', w: 'wood', g: 'gold', s: 'stone' })[k] || k, v])))} · ${def.time} 秒 · 占 TC</div>
        ${!inProgress && !ev ? '<button type="button" data-tctech-cancel>取消研究计划</button>' : ''}
      </div>`;
    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    menu.style.left = `${Math.min(window.innerWidth - 245, r.left)}px`;
    menu.style.top = `${Math.min(window.innerHeight - 160, r.bottom + 4)}px`;
    const cancel = menu.querySelector('[data-tctech-cancel]');
    if (cancel) cancel.onclick = () => {
      cancelTcTech(id);
      closePlusMenu();
    };
    setTimeout(() => document.addEventListener('pointerdown', outsidePlus, { once: true }), 0);
  }

  // 把出生档案与计划末端对齐：缩短时删除末端之后的档案；
  // 未断农时，向下延长会给每个新 25 秒槽补一个“继承上一去向”的档案。
  function syncManualBirths(end) {
    const limit = Math.max(0, Math.round(end));
    const list = (ui.input.manualBirths || []).filter(m => m.time <= limit)
      .sort((a, b) => a.time - b.time);
    if (!ui.stopped) {
      // 从最后一条档案继续，而不是永远回到绝对 25 秒网格。
      // 这样“断农后在某个时刻恢复出农”会把后续槽位整体改到该时刻 +25 秒。
      let t = list.length ? list[list.length - 1].time + 25 : 25;
      while (t < limit) {
        list.push({ time: t, inherit: true });
        t += 25;
      }
    }
    ui.input.manualBirths = list;
    ui.moveRows = (ui.moveRows || []).filter(t => t <= limit);
    ui.input.moves = (ui.input.moves || []).filter(m => m.t <= limit);
  }

  function buildRows() {
    const byTime = new Map();
    const add = (t, extra) => {
      const time = Math.max(0, Math.round(t));
      const prev = byTime.get(time) || { time };
      byTime.set(time, Object.assign(prev, extra));
    };

    add(0, { initial: true });
    result.births.forEach(b => add(b.t, { birth: b }));
    ui.moveRows.forEach(t => add(t, { move: true }));
    const ageWins = ageWindows();
    const tcWins = tcTechWindows();
    const tcActiveWins = tcWins.filter(w => !w.waiting);

    const last = result.births.length ? result.births[result.births.length - 1].t : 0;
    const end = ui.boardEnd;
    // 即使时间轴的末端刚好压在最后一个村民的出生时刻，也保留下一格“+”，
    // 让玩家可以在最后一个村民之后直接选择升时代 / TC 科技。
    const tail = last + 25;
    const loopEnd = Math.max(end, tail);
    // 从最后一次实际出生 +25 秒继续；恢复出农后不会退回旧的 25 秒网格。
    // 升时代期间不能出农，也不给“加村民”行：下一个时间行直接是完成时刻。
    for (let t = tail; t <= loopEnd; t += 25) {
      if (ageWins.some(w => t > w.start && t < w.end)) continue;
      if (tcActiveWins.some(w => t > w.start && t < w.end)) continue;
      if (!byTime.has(t)) add(t, { plus: true });
    }
    ageWins.forEach(w => {
      add(w.start, { ageStart: true, age: w.age, ageWaiting: !!w.waiting });
      if (!w.waiting) add(w.end, { ageEnd: true, age: w.age });
    });
    tcWins.forEach(w => {
      add(w.start, { tcTechStart: w });
      add(w.end, { tcTechEnd: w });
    });

    const list = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
    return list.map(row => {
      const frame = T.frameAt(result, row.time);
      const birth = row.birth || null;
      const isInitial = !!row.initial;
      const isMove = !!row.move && !birth && !isInitial;
      let kind = isInitial ? 'initial' : birth ? 'birth' : isMove ? 'move'
        : row.ageStart ? 'age-start' : row.ageEnd ? 'age-end'
        : row.tcTechStart ? 'tc-tech-start' : row.tcTechEnd ? 'tc-tech-end'
        : (ui.stopped ? 'ghost' : 'plus');
      row.kind = kind;
      row.frame = frame;
      row.birth = birth;
      row.height = kind === 'move' ? MOVE_H : SNAP_H;
      // “+ 加村民”展示的是下一个村民槽位，人数比当前帧多 1。
      row.pop = kind === 'plus' ? frame.pop + 1 : frame.pop;
      row.archives = [];
      if (isInitial) {
        for (let i = 0; i < ui.input.startVillagers; i++) {
          row.archives.push({ pool: ui.input.startPool, initial: true });
        }
      } else if (birth) {
        row.archives.push({
          pool: birth.targetPool,
          actual: birth.pool,
          redirected: !!birth.redirected,
          explicit: !!birth.explicit
        });
      }
      return row;
    });
  }

  function rowAt(t) {
    if (!rows.length) return null;
    return rows.reduce((best, row) => Math.abs(row.time - t) < Math.abs(best.time - t) ? row : best, rows[0]);
  }

  function playheadTop() {
    return Math.max(0, playhead * PX_PER_SEC + 2);
  }

  function buildPoolIcons(row) {
    const f = row.frame;
    const list = [];
    const idleBuilders = Math.max(0, Math.round(f.pools?.build || 0));
    for (let i = 0; i < idleBuilders; i++) list.push({ idle: true, i });
    Object.entries(f.builds || {}).forEach(([id, b]) => {
      const n = Math.max(0, Math.round(b.builders || 0));
      for (let i = 0; i < n; i++) list.push({ build: id, name: b.name, i, info: b });
    });
    if (!list.length) return '<span class="plan-empty">—</span>';
    const size = list.length > 16 ? 10 : list.length > 12 ? 11 : list.length > 8 ? 13 : 16;
    const tcBuildBirth = row.birth && (row.birth.targetPool === 'build' || row.birth.pool === 'build');
    return list.map((item, idx) => {
      if (item.idle) {
        const locked = tcBuildBirth && idx === idleBuilders - 1;
        return `<button type="button" class="plan-icon idle ${locked ? 'locked' : ''}"
          draggable="${locked ? 'false' : 'true'}" data-time="${row.time}" data-pool="build" data-idx="${idx}"
          data-build-idle="1" data-locked="${locked ? '1' : '0'}"
          style="--sz:${size}px;--pc:#68736a"
          title="${locked ? '由当前 TC 计划新生，需改 TC 计划' : '建筑池待命：点击选择建筑，或拖到其它池'}">闲</button>`;
      }
      const b = item.info || {};
      const plan = (ui.input.builds || []).find(x => x.id === item.build);
      const currentStart = b.startedAt != null && Math.abs(b.startedAt - row.time) < 1;
      const locked = !!(plan && plan.tcLocked) || b.tcLocked || !currentStart || (tcBuildBirth && b.from === 'build');
      return `<button type="button" class="plan-icon build ${locked ? 'locked' : ''}"
        draggable="${locked ? 'false' : 'true'}" data-time="${row.time}" data-pool="build:${item.build}"
        data-idx="${idx}" data-build-id="${item.build}" data-build-from="${b.from || 'build'}" data-current-start="${currentStart ? '1' : '0'}"
        style="--sz:${size}px;--pc:#93a6bf"
        title="${locked ? `施工：${item.name}（已开工或由当前 TC 计划派出，不能拖动）` : '本行开始建造：可拖回其它池，计划保留并等待重新派人'}">工</button>`;
    }).join('');
  }

  function poolIcons(row, res) {
    const f = row.frame;
    const ids = res === 'food' ? FOOD_ORDER : [res];
    const list = [];
    ids.forEach(id => {
      const n = Math.max(0, Math.round(f.pools[id] || 0));
      const idle = Math.max(0, Math.round((f.idlePools && f.idlePools[id]) || 0));
      for (let i = 0; i < n; i++) {
        list.push({ pool: id, i, idle: i >= n - idle });
      }
    });
    if (!list.length) return '<span class="plan-empty">—</span>';
    const size = list.length > 16 ? 10 : list.length > 12 ? 11 : list.length > 8 ? 13 : 16;
    return list.map((item, idx) => {
      const selectedKey = `${row.time}|${item.pool}|${idx}`;
      const poolCount = Math.max(0, Math.round(f.pools[item.pool] || 0));
      const locked = !!(row.birth && row.birth.targetPool === item.pool && poolCount === 1);
      return `<button type="button" class="plan-icon ${item.idle ? 'idle' : ''} ${locked ? 'locked' : ''} ${selected.has(selectedKey) ? 'selected' : ''}"
        draggable="${locked ? 'false' : 'true'}" data-time="${row.time}" data-pool="${item.pool}" data-idx="${idx}" data-locked="${locked ? '1' : '0'}"
        style="--sz:${size}px;--pc:${item.idle ? '#68736a' : poolColor(item.pool)}"
        title="${locked ? '由当前 TC 计划新生，需改 TC 计划' : `${poolName(item.pool)}${item.idle ? ' · 闲置（资源耗尽）' : ' · 拖到其他池抽调；点击可切换食物来源'}`}">${item.idle ? '闲' : poolName(item.pool).slice(0, 1)}</button>`;
    }).join('');
  }

  function ageRowLabel(row) {
    if (row.ageStart) {
      return row.ageWaiting
        ? `<span class="plan-tc-small">🏰 升${AGE_LABELS[row.age] || row.age}时代 · 等待资源/TC</span>`
        : `<span class="plan-tc-small">🏰 升${AGE_LABELS[row.age] || row.age}时代 · 占 TC</span>`;
    }
    if (row.ageEnd) {
      return `<span class="plan-tc-small">到达${AGE_LABELS[row.age] || row.age}时代</span>`;
    }
    return '';
  }

  function archiveHtml(row) {
    if (row.kind === 'move') {
      const canResume = ui.stopped && ui.input.stopTrainingAt != null &&
        row.time >= ui.input.stopTrainingAt;
      return ageRowLabel(row) + '<span class="plan-diamond">◆</span><span class="plan-tc-small">调配节点</span>' +
        (canResume
          ? `<button type="button" class="plan-node-resume" data-resume-time="${row.time}" title="从此刻开始生产新村民，下一村民 +25 秒">▶ 出农</button>`
          : '') +
        `<button type="button" class="plan-node-del" data-del-move-time="${row.time}" title="删除该调配节点">×</button>`;
    }
    if (row.kind === 'age-start') {
      return ageRowLabel(row);
    }
    if (row.kind === 'age-end') {
      return ageRowLabel(row);
    }
    if (row.kind === 'tc-tech-start' || row.kind === 'tc-tech-end') {
      return tcTechRowLabel(row);
    }
    if (row.kind === 'plus' || row.kind === 'ghost') {
      const ageWin = ageWindows().find(w => row.time > w.start && row.time < w.end);
      if (ageWin) {
        return `<span class="plan-tc-small">升${AGE_LABELS[ageWin.age] || ageWin.age}时代中</span>`;
      }
      if (tcTechWindowAt(row.time)) {
        return '<span class="plan-tc-small">TC 科技研究中</span>';
      }
      return `<button type="button" class="plan-plus" data-add-time="${row.time}" title="选择下一步：新生村民去向 / TC 科技 / 升时代 / 断农">+</button>` +
        `<span class="plan-tc-small">${row.kind === 'ghost' ? '已停村民' : '加村民'}</span>`;
    }
    const squares = row.archives.map((a, i) => {
      const color = poolColor(a.pool);
      const editable = a.initial ? 'data-initial="1"' : (row.birth ? `data-birth-ordinal="${row.birth.ordinal}"` : '');
      return `<span class="plan-sq editable ${a.redirected ? 'redirected' : ''}" ${editable} style="--pc:${color}" title="${a.initial ? '起始村民去向' : '第 ' + row.birth.ordinal + ' 个村民的出生去向'}：${poolName(a.pool)}（点击修改）"></span>`;
    }).join('');
    return ageRowLabel(row) + `<span class="plan-archive">${squares}</span>`;
  }

  function alertKindTitle(kind) {
    if (kind === 'meat_depleted') return '肉类耗尽，村民原地闲置';
    if (kind === 'farm_wood_short') return '木材不足，农田补种/开田暂停';
    if (kind === 'food_short') return '食物不足，无法继续出农';
    if (kind === 'wood_short_for_house') return '木材不足，无法建房';
    if (kind === 'pop_blocked') return '人口/房屋卡住';
    if (kind === 'build_short') return '建造资源不足，计划等待';
    if (kind === 'build_wait_source') return '建造等待目标池村民';
    if (kind === 'plan_rejected') return '计划被拒绝，未开始';
    if (kind === 'plan_delayed') return '计划已顺延开始';
    return '村民闲置';
  }

  function alertPriority(kinds) {
    for (const k of ['plan_rejected', 'plan_delayed', 'build_short', 'build_wait_source', 'meat_depleted', 'food_short', 'farm_wood_short', 'wood_short_for_house', 'pop_blocked', 'idle']) {
      if (kinds.includes(k)) return k;
    }
    return 'idle';
  }

  function alertKindsText(kinds) {
    return kinds.map(alertKindTitle).join('；');
  }

  function collectAlerts() {
    const map = new Map();
    const add = (time, kind, label) => {
      const t = Math.round(Number(time));
      if (!isFinite(t) || t < 0 || t > ui.boardEnd + 1) return;
      let entry = map.get(t);
      if (!entry) {
        entry = { time: t, kinds: [], labels: [] };
        map.set(t, entry);
      }
      if (!entry.kinds.includes(kind)) entry.kinds.push(kind);
      if (label && !entry.labels.includes(label)) entry.labels.push(label);
    };
    (result.events || []).forEach(ev => {
      if (ev.kind === 'idle') {
        add(ev.t, ev.pool === 'meat' ? 'meat_depleted' : 'idle', ev.label || `${ev.people || 0} 人闲置`);
      } else if (ev.kind === 'warning') {
        const k = ev.warningKind;
        if (['food_short', 'farm_wood_short', 'wood_short_for_house', 'pop_blocked', 'build_short', 'build_wait_source', 'plan_rejected', 'plan_delayed'].includes(k)) {
          add(ev.t, k, (ev.warning && (ev.warning.detail || ev.warning.title)) || ev.label);
        }
      }
    });
    (result.warnings || []).forEach(w => {
      if (['food_short', 'farm_wood_short', 'wood_short_for_house', 'pop_blocked', 'build_short', 'build_wait_source', 'plan_rejected', 'plan_delayed'].includes(w.kind)) {
        add(w.t, w.kind, w.detail || w.title);
      }
    });
    let prevIdle = 0;
    (result.frames || []).forEach(f => {
      if (f.idle > 0 && prevIdle === 0) add(f.t, 'idle', `${f.idle} 人闲置`);
      prevIdle = f.idle || 0;
    });
    return Array.from(map.values()).sort((a, b) => a.time - b.time);
  }

  function alertLabel(a) {
    return `${fmtTime(a.time)} · ${alertKindsText(a.kinds)}${a.labels.length ? `：${a.labels.join('；')}` : ''}`;
  }

  function escAttr(s) {
    return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  }

  function showAlertTip(dot, evt) {
    const tip = $('#planAlertTip');
    if (!tip) return;
    const alert = dot._alert;
    if (!alert) return;
    tip.innerHTML = `<div class="tip-title">${fmtTime(alert.time)} · 事件警报</div>
      ${alert.kinds.map(k => `<div class="tip-line"><span>${escAttr(alertKindTitle(k))}</span></div>`).join('')}
      ${alert.labels.map(x => `<div class="tip-line"><span>${escAttr(x)}</span></div>`).join('')}
      <div class="tip-line"><span>点击空白关闭 · 双击打开此秒调配弹窗</span></div>`;
    tip.hidden = false;
    moveAlertTip(evt);
  }

  function moveAlertTip(evt) {
    const tip = $('#planAlertTip');
    if (!tip || tip.hidden) return;
    const pad = 10;
    let left = evt.clientX + 14;
    let top = evt.clientY + 12;
    const w = tip.offsetWidth || 200;
    const h = tip.offsetHeight || 100;
    if (left + w + pad > window.innerWidth) left = evt.clientX - w - 14;
    if (top + h + pad > window.innerHeight) top = evt.clientY - h - 12;
    tip.style.left = `${Math.max(pad, left)}px`;
    tip.style.top = `${Math.max(pad, top)}px`;
  }

  function hideAlertTip() {
    const tip = $('#planAlertTip');
    if (tip) tip.hidden = true;
  }

  let moveTipPinned = false;
  let moveTipTimer = null;
  let activeMoveAnchor = null;

  function buildMoveGroups() {
    const moves = rows
      .filter(row => row.kind === 'move')
      .sort((a, b) => a.time - b.time);
    const groups = [];
    moves.forEach(row => {
      const last = groups[groups.length - 1];
      if (last && row.top - last.rows[last.rows.length - 1].top < 20) {
        last.rows.push(row);
      } else {
        groups.push({ rows: [row] });
      }
    });
    return groups;
  }

  function moveGroupHtml(groups) {
    return groups.map((group, gi) => {
      const lines = group.rows.map(row =>
        `<div class="plan-move-line" style="top:${row.top}px"></div>`).join('');
      const first = group.rows[0];
      const count = group.rows.length > 1 ? group.rows.length : 0;
      return `${lines}
        <button type="button" class="plan-move-anchor ${count ? 'cluster' : ''}"
          data-move-group="${gi}" style="top:${first.top}px"
          title="${escAttr(group.rows.map(r => fmtTime(r.time)).join(' / '))}">◆${count ? `<b>${count}</b>` : ''}</button>`;
    }).join('');
  }

  function moveTipHtml(group) {
    let html = `<div class="tip-title">${fmtTime(group.rows[0].time)} · 调配节点${group.rows.length > 1 ? `（${group.rows.length} 个）` : ''}</div>`;
    group.rows.forEach(row => {
      const moves = (ui.input.moves || []).filter(m => m.t === row.time);
      if (!moves.length) {
        html += `<div class="plan-move-item"><span>${fmtTime(row.time)} · 调配</span>
          <button type="button" class="plan-del" data-del-move-time="${row.time}" title="删除">×</button></div>`;
        return;
      }
      moves.forEach(m => {
        const canResume = ui.stopped && ui.input.stopTrainingAt != null && row.time >= ui.input.stopTrainingAt;
        html += `<div class="plan-move-item">
          <span><b>${fmtTime(m.t)}</b> ${poolName(m.from)} → ${poolName(m.to)} · ${m.count} 人</span>
          ${canResume ? `<button type="button" class="plan-node-resume" data-resume-time="${row.time}" title="从此刻恢复出农">▶ 出农</button>` : ''}
          <button type="button" class="plan-del" data-del-move-id="${m.id}" title="删除">×</button>
        </div>`;
      });
    });
    html += '<div class="tip-line">单击定位；拖动资源图标可新建调配</div>';
    return html;
  }

  function positionMoveTip(evt) {
    const tip = $('#planMoveTip');
    if (!tip || tip.hidden) return;
    const pad = 10;
    let left = evt.clientX + 14;
    let top = evt.clientY + 12;
    const w = tip.offsetWidth || 240;
    const h = tip.offsetHeight || 100;
    if (left + w + pad > window.innerWidth) left = evt.clientX - w - 14;
    if (top + h + pad > window.innerHeight) top = evt.clientY - h - 12;
    tip.style.left = `${Math.max(pad, left)}px`;
    tip.style.top = `${Math.max(pad, top)}px`;
  }

  function showMoveTip(anchor, evt) {
    clearTimeout(moveTipTimer);
    const tip = $('#planMoveTip');
    if (!tip || !anchor._moveGroup) return;
    if (activeMoveAnchor !== anchor) moveTipPinned = false;
    activeMoveAnchor = anchor;
    tip.innerHTML = moveTipHtml(anchor._moveGroup);
    tip.hidden = false;
    tip.onpointerenter = () => clearTimeout(moveTipTimer);
    tip.onpointerleave = scheduleHideMoveTip;
    positionMoveTip(evt);
    $$('[data-del-move-id]', tip).forEach(btn => {
      btn.onclick = (e) => {
        e.stopPropagation();
        deleteMoveById(btn.dataset.delMoveId);
      };
    });
    $$('[data-del-move-time]', tip).forEach(btn => {
      btn.onclick = (e) => {
        e.stopPropagation();
        deleteMovesAt(Number(btn.dataset.delMoveTime));
      };
    });
    $$('[data-resume-time]', tip).forEach(btn => {
      btn.onclick = (e) => {
        e.stopPropagation();
        resumeTrainingAt(Number(btn.dataset.resumeTime));
        hideMoveTip();
      };
    });
  }

  function scheduleHideMoveTip() {
    if (moveTipPinned) return;
    clearTimeout(moveTipTimer);
    moveTipTimer = setTimeout(() => hideMoveTip(), 160);
  }

  function hideMoveTip(force) {
    if (moveTipPinned && !force) return;
    clearTimeout(moveTipTimer);
    const tip = $('#planMoveTip');
    if (tip) tip.hidden = true;
    moveTipPinned = false;
    activeMoveAnchor = null;
  }

  function bindMoveAnchor(anchor, evt) {
    anchor.addEventListener('pointerenter', e => showMoveTip(anchor, e));
    anchor.addEventListener('pointermove', positionMoveTip);
    anchor.addEventListener('pointerleave', scheduleHideMoveTip);
    anchor.addEventListener('click', e => {
      e.stopPropagation();
      if (!anchor._moveGroup) return;
      setPlayhead(anchor._moveGroup.rows[0].time);
      moveTipPinned = !moveTipPinned;
      if (moveTipPinned) showMoveTip(anchor, e); else hideMoveTip(true);
    });
  }

  function renderBoard() {
    const board = $('#planBoard');
    if (!board) return;
    hideMoveTip(true);
    let bottom = 0;
    const ageWins = ageWindows();
    const tcWins = tcTechWindows();
    rows.forEach(row => { row.top = row.time * PX_PER_SEC; });
    const rowsHtml = rows.filter(row => row.kind !== 'move').map(row => {
      bottom = Math.max(bottom, row.top + row.height);
      const timeLabel = fmtTime(row.time);
      const isActive = Math.abs(row.time - playhead) < 12;
      const ageHint = row.ageStart
        ? `<button type="button" class="plan-age-time" data-age-edit="${row.time}" data-age="${row.age}" title="${row.ageWaiting ? `升${AGE_LABELS[row.age] || row.age}时代等待资源/TC` : `升${AGE_LABELS[row.age] || row.age}时代开始`}：点击更改/取消">🏰</button>`
        : row.ageEnd
          ? `<span class="plan-age-time done" title="到达${AGE_LABELS[row.age] || row.age}时代">🏰</span>`
          : '';
      const tcTechHint = row.tcTechStart
        ? `<button type="button" class="plan-tctech-time" data-tctech-edit="${row.time}" data-tctech-id="${row.tcTechStart.id}" title="${row.tcTechStart.waiting ? '等待资源/TC' : `研究${row.tcTechStart.name}开始`}：点击取消/查看">🏛</button>`
        : row.tcTechEnd
          ? `<span class="plan-tctech-time done" title="完成${row.tcTechEnd.name}">🏛</span>`
          : '';
      return `<div class="plan-row ${row.kind} ${isActive ? 'active' : ''}" data-time="${row.time}" style="height:${row.height}px;top:${row.top}px">
        <div class="plan-time"><span>${timeLabel}</span>${ageHint}${tcTechHint}</div>
        <div class="plan-tc">
          <span class="plan-pop">${row.pop}</span>
          ${archiveHtml(row)}
        </div>
        <div class="plan-pool" data-target="food"><div class="plan-icons">${poolIcons(row, 'food')}</div></div>
        <div class="plan-pool" data-target="wood"><div class="plan-icons">${poolIcons(row, 'wood')}</div></div>
        <div class="plan-pool" data-target="gold"><div class="plan-icons">${poolIcons(row, 'gold')}</div></div>
        <div class="plan-pool" data-target="stone"><div class="plan-icons">${poolIcons(row, 'stone')}</div></div>
        <div class="plan-pool" data-target="build"><div class="plan-icons">${buildPoolIcons(row)}</div></div>
      </div>`;
    }).join('');
    const handleTop = Math.max(viewEnd() * PX_PER_SEC, bottom) + 6;
    const ageBands = ageWins.filter(w => !w.waiting).map(w =>
      `<div class="plan-age-band" style="top:${w.start * PX_PER_SEC}px;height:${Math.max(8, (w.end - w.start) * PX_PER_SEC)}px" title="升${AGE_LABELS[w.age]}时代：${fmtTime(w.start)}–${fmtTime(w.end)}，占 TC，不能出农">
          <span>🏰 ${AGE_LABELS[w.age]} ${fmtTime(w.start)}–${fmtTime(w.end)}</span>
        </div>`).join('');
    const nextMarkerAge = ageEarliestAge || (result && T.NEXT_AGE[result.age]);
    const nextMarkerDef = nextMarkerAge && T.AGE_DEFS && T.AGE_DEFS[nextMarkerAge];
    const ageHtml = ageBands + (ageEarliest != null
      ? `<button type="button" class="plan-age-marker" data-age-earliest="${ageEarliest}"
          style="top:${ageEarliest * PX_PER_SEC}px;${ageMarkerVisible() ? '' : 'display:none'}" title="最早 ${fmtTime(ageEarliest)} 可点升${AGE_LABELS[nextMarkerAge] || nextMarkerAge}（${ageCostText(nextMarkerAge)}，占 TC ${nextMarkerDef ? nextMarkerDef.time : 0} 秒）">
          <span>🏰</span>
        </button>`
      : '');
    const tcBandHtml = tcWins.map(w =>
      `<div class="plan-tctech-band ${w.waiting ? 'waiting' : ''}" style="top:${w.start * PX_PER_SEC}px;height:${Math.max(8, (w.end - w.start) * PX_PER_SEC)}px" title="TC 科技 ${w.name}：${fmtTime(w.start)}–${fmtTime(w.end)}，占 TC">
        <span>🏛 ${w.name}</span>
      </div>`).join('');
    const alerts = collectAlerts();
    const alertHtml = alerts.length ? `<div class="plan-alert-rail" aria-label="事件警报轴">${alerts.map((a, i) =>
      `<button type="button" class="plan-alert-dot ${alertPriority(a.kinds)}" style="top:${a.time * PX_PER_SEC}px"
        data-alert-index="${i}" title="${escAttr(alertLabel(a))}" aria-label="${escAttr(alertLabel(a))}"></button>`).join('')}</div>` : '';
    board.innerHTML = rowsHtml + ageHtml + tcBandHtml + alertHtml +
      `<div class="plan-playhead" id="planPlayhead"></div>` +
      `<div class="plan-hover" id="planHover"><button type="button" id="planHoverAdd" title="在悬停时刻插入调配节点">◆＋</button><span id="planHoverTime">0:00</span></div>` +
      `<div class="plan-extend-handle" id="planExtendHandle" style="top:${handleTop}px" title="向上或向下拖动，按秒平滑调整时间轴">⇕ 上下拖动调整时间轴</div>`;
    board.style.height = `${handleTop + 30}px`;
    const line = $('#planPlayhead');
    if (line) line.style.top = `${playheadTop()}px`;
    $$('.plan-alert-dot', board).forEach((dot, i) => { dot._alert = alerts[i]; });
    bindBoard();
    updatePlayheadUI();
  }

  function renderSummary() {
    const wrap = $('#planSummary');
    if (!wrap || !result) return;
    const f = T.frameAt(result, playhead);
    const foodBits = FOOD_ORDER
      .filter(id => (f.pools[id] || 0) > 0)
      .map(id => `${poolShort(id)} ${f.pools[id]}`)
      .join(' · ') || '—';
    const status = f.tc.status === 'train' ? '训练中'
      : f.tc.status === 'age' ? (f.tc.label || '升时代中')
      : f.tc.status === 'tcTech' ? (f.tc.label || 'TC 科技研究中')
      : (TC_LABELS[f.tc.status] || f.tc.status);
    const ageLabel = AGE_LABELS[f.age] || f.age;
    const planSpan = Math.max(25, ui.boardEnd);
    const utilization = Math.min(100, (result.ledger.train / planSpan) * 100);
    const preq = f.agePrereq;
    const preqText = preq && !preq.met
      ? ` · 升${AGE_LABELS[preq.age] || ''}需 ${preq.need} 个${preq.label}（已 ${preq.count}）`
      : '';
    wrap.innerHTML = `
      <div class="plan-kpi"><b>${f.pop}</b><span>人口 / 上限 ${f.houseCap}</span></div>
      <div class="plan-kpi"><b class="food">${fmt(f.stock.food)}</b><span>食物 · ${foodBits}</span></div>
      <div class="plan-kpi"><b class="wood">${fmt(f.stock.wood)}</b><span>木材</span></div>
      <div class="plan-kpi"><b class="gold">${fmt(f.stock.gold)}</b><span>黄金</span></div>
      <div class="plan-kpi"><b class="stone">${fmt(f.stock.stone)}</b><span>石头</span></div>
      <div class="plan-kpi ${f.idle ? 'has-idle' : ''}"><b>${utilization.toFixed(0)}%</b><span>TC 训练占用 · ${status} · ${ageLabel}时代${preqText}${f.idle ? ` · 闲置 ${f.idle}` : ''}</span></div>`;
    const foodTotal = (f.pools.meat || 0) + (f.pools.berries || 0) + (f.pools.farm || 0);
    const assign = $('#planAssign');
    if (assign) {
      const bits = FOOD_ORDER
        .filter(id => (f.pools[id] || 0) > 0)
        .map(id => `${poolShort(id)} ${f.pools[id]}`)
        .join(' · ');
      assign.innerHTML = `当前分配：食物 <b>${foodTotal}</b> 人${bits ? `（${bits}）` : ''}
        · 木材 <b>${f.pools.wood || 0}</b> · 黄金 <b>${f.pools.gold || 0}</b>
        · 石头 <b>${f.pools.stone || 0}</b> · 闲置 <b>${f.idle || 0}</b>
        <span class="plan-muted">（播放头时刻）</span>`;
    }
  }

  function renderMoves() {
    const wrap = $('#planMoves');
    if (!wrap) return;
    const moves = ui.input.moves || [];
    if (!moves.length) {
      wrap.innerHTML = '<span class="plan-muted">尚无抽调。直接拖动任意资源池里的小方块到另一个池，即可生成调配记录。</span>';
      return;
    }
    wrap.innerHTML = `<div class="plan-move-title">调配记录 <span>拖动图标生成 · 点击时刻跳转</span></div>` +
      moves.map(m => `<div class="plan-move-row" data-move-time="${m.t}">
        <button type="button" class="plan-link" data-jump="${m.t}">${fmtTime(m.t)}</button>
        <span>${poolName(m.from)} → ${poolName(m.to)}</span>
        <b>${m.count} 人</b>
        <button type="button" class="plan-del" data-del-move="${m.id}" title="删除">×</button>
      </div>`).join('');
    $$('[data-jump]', wrap).forEach(btn => {
      btn.onclick = () => setPlayhead(Number(btn.dataset.jump));
    });
    $$('[data-del-move]', wrap).forEach(btn => {
      btn.onclick = () => {
        ui.input.moves = (ui.input.moves || []).filter(m => m.id !== btn.dataset.delMove);
        simulate();
        renderAll();
        toast('已删除该笔调配');
      };
    });
  }

  function buildCostText(cost) {
    const names = { food: '食物', wood: '木材', gold: '黄金', stone: '石头' };
    return Object.keys(names).filter(k => cost && cost[k]).map(k => `${cost[k]} ${names[k]}`).join(' + ') || '免费';
  }

  const AGE_LABELS = { dark: '黑暗', feudal: '封建', castle: '城堡', imperial: '帝王' };
  const BUILD_CATEGORY_LABELS = {
    economic: '经济建筑', military: '军事建筑', defense: '防御建筑',
    science: '科技建筑', water: '水上建筑', special: '升级 / 特殊'
  };
  const BUILD_CATEGORY_ORDER = ['economic', 'military', 'defense', 'science', 'water', 'special'];
  const AGE_ORDER = ['dark', 'feudal', 'castle', 'imperial'];

  function buildCategory(b) {
    if (b.category && BUILD_CATEGORY_LABELS[b.category]) return b.category;
    return b.kind === 'economic' ? 'economic' : 'military';
  }

  function buildTagHtml(b) {
    const tags = [];
    if (b.unique) tags.push(`<i class="plan-tag-civ">${b.civs && b.civs.length ? `专属 ${b.civs.join('/')}` : '文明专属'}</i>`);
    if (b.water) tags.push('<i class="plan-tag-water">水上</i>');
    if (b.upgrade) tags.push('<i class="plan-tag-special">升级</i>');
    if (b.special) tags.push('<i class="plan-tag-special">特殊</i>');
    return tags.length ? `<span class="plan-build-tags">${tags.join('')}</span>` : '';
  }

  function buildTagsText(b) {
    const tags = [];
    if (b.unique) tags.push(b.civs && b.civs.length ? `专属 ${b.civs.join('/')}` : '文明专属');
    if (b.water) tags.push('水上');
    if (b.upgrade) tags.push('升级');
    if (b.special) tags.push('特殊');
    return tags.join(' · ');
  }

  function buildReturnText(b) {
    if (b.returnTarget === 'auto') {
      return b.kind === 'economic' && b.relatedPool
        ? `自动 → ${poolShort(b.relatedPool)}`
        : '自动 → 原池';
    }
    if (b.returnTarget === 'source') return '回原池';
    if (b.returnTarget === 'build') return '建筑池（待命）';
    return poolName(b.returnTarget);
  }

  function renderFarmCard() {
    const box = $('#planFarmSummary');
    if (!box || !result) return;
    const f = T.frameAt(result, playhead);
    const count = Math.round(f.farmCount || 0);
    const food = Math.round(f.farmFood || 0);
    const seeding = Math.round(f.farmSeeding || 0);
    const farmers = Math.round(f.pools?.farm || 0);
    box.innerHTML = `
      <div class="plan-farm-stat"><span>当前农田</span><b>${count}</b><small>块</small></div>
      <div class="plan-farm-stat"><span>剩余食物</span><b>${food}</b><small>总食物</small></div>
      <div class="plan-farm-stat"><span>农夫</span><b>${farmers}</b><small>人</small></div>
      <div class="plan-farm-stat"><span>播种中</span><b>${seeding}</b><small>块</small></div>`;
    const cb = $('#planFarmReseed');
    if (cb) cb.checked = !!ui.input.farmReseed;
  }

  function bindFarmCard() {
    const cb = $('#planFarmReseed');
    if (!cb) return;
    cb.addEventListener('change', () => {
      ui.input.farmReseed = !!cb.checked;
      const settingsCb = $('#planReseed');
      if (settingsCb) settingsCb.checked = !!cb.checked;
      simulate();
      renderAll();
    });
  }

  function techCostLabel(cost) {
    const names = { food: '食物', wood: '木材', gold: '黄金', stone: '石头' };
    const keys = T.TECH_COST_KEYS || { f: 'food', w: 'wood', g: 'gold', s: 'stone' };
    return Object.keys(cost || {})
      .filter(k => cost[k])
      .map(k => `${cost[k]} ${names[keys[k] || k] || k}`)
      .join(' + ') || '—';
  }

  function renderTechs() {
    const card = $('#planTechCard');
    if (!card || !result) return;
    const f = T.frameAt(result, playhead);
    const plan = ui.input.techPlan || [];
    const autoOn = ui.input.autoMilitaryUpgrades !== false;
    const available = (T.RESEARCH_ORDER || []).filter(id => T.isTechActive(id)
      && (!autoOn || !T.isAutoQueueTech || !T.isAutoQueueTech(id))
      && !plan.some(item => item.id === id) && !f.techs?.[id]);
    const add = $('#planTechAdd');
    if (add) {
      add.disabled = !available.length;
      add.textContent = available.length ? '＋ 添加科技' : '全部科技已加入';
    }
    const counts = f.techBuildings || {};
    const buildings = $('#planTechBuildings');
    if (buildings) {
      const types = (T.RESEARCH_ACTIVE_GROUPS || []).filter(type =>
        (counts[type] || 0) > 0 ||
        plan.some(item => (T.RESEARCH_TECHS[item.id] || {}).building === type)
      );
      buildings.innerHTML = types.length
        ? types.map(type => `<span>${T.TECH_BUILDING_NAMES[type] || type} <b>${counts[type] || 0}</b></span>`).join(' · ')
        : '<span>暂无研究建筑</span>';
    }
    const list = $('#planTechList');
    if (!list) return;
    if (!plan.length) {
      list.innerHTML = '<div class="plan-tech-empty">还没有科技计划。点击上方「＋ 添加科技」，从按建筑分组的科技树中选择；每行可设置触发方式。</div>';
      return;
    }
    list.innerHTML = plan.map((item, index) => {
      const id = item.id;
      const def = T.RESEARCH_TECHS[id];
      const st = (f.techStates || {})[id] || {};
      const status = st.status || 'unplanned';
      const trigger = ['time', 'age', 'ageup'].includes(item.trigger) ? item.trigger : 'age';
      const triggerAge = item.triggerAge || def.age;
      const ageOptions = AGE_ORDER
        .filter(a => trigger !== 'ageup' || a !== 'dark')
        .map(a => `<option value="${a}" ${triggerAge === a ? 'selected' : ''}>${AGE_LABELS[a]}</option>`)
        .join('');
      const triggerFields = trigger === 'time'
        ? `<input type="number" min="0" max="3600" step="5" value="${item.start || 0}" data-tech-field="start" title="研究开始时刻">`
        : (trigger === 'age' || trigger === 'ageup')
          ? `<select data-tech-field="triggerAge" title="触发时代">${ageOptions}</select>`
          : '';
      
      return `<div class="plan-tech-row ${status}" data-tech-id="${id}">
        <span class="plan-tech-order">${index + 1}</span>
        <div class="plan-tech-main">
          <b>${def.name}</b>
          <span class="plan-tech-meta">${techCostLabel(st.cost || def.cost)} · ${def.time} 秒 · ${T.TECH_BUILDING_NAMES[def.building]} · ${AGE_LABELS[def.age] || def.age}时代${def.effect ? ` · ${def.effect}` : ''}${item.autoUpgrade ? ' · <i class="plan-tech-auto">自动排入</i>' : ''}</span>
        </div>
        <label class="plan-tech-trigger">触发
          <select data-tech-field="trigger" title="计划触发方式">
            <option value="time" ${trigger === 'time' ? 'selected' : ''}>指定时刻</option>
            <option value="age" ${trigger === 'age' ? 'selected' : ''}>到达时代</option>
            <option value="ageup" ${trigger === 'ageup' ? 'selected' : ''}>点下升级</option>
          </select>
          ${triggerFields}
          <span>${trigger === 'time' ? '失败即拒绝' : '失败则顺延'}</span>
        </label>
        <span class="plan-tech-state ${status}">${st.label || '等待'}</span>
        <span class="plan-tech-actions">
          <button type="button" data-tech-action="up" data-tech-id="${id}" ${index === 0 ? 'disabled' : ''} title="上移">↑</button>
          <button type="button" data-tech-action="down" data-tech-id="${id}" ${index === plan.length - 1 ? 'disabled' : ''} title="下移">↓</button>
          <button type="button" data-tech-action="remove" data-tech-id="${id}" title="移除">×</button>
        </span>
      </div>`;
    }).join('');
  }

  function addTechPlan(id) {
    if (!T.RESEARCH_TECHS || !T.RESEARCH_TECHS[id] || !T.isTechActive(id)) return;
    if (ui.input.autoMilitaryUpgrades !== false && T.isAutoQueueTech && T.isAutoQueueTech(id)) {
      toast('单位升级科技由军事计划自动排入；先关闭军事卡的“升级科技自动排入”再手动添加');
      return;
    }
    if ((ui.input.techPlan || []).some(item => item && item.id === id)) return;
    const def = T.RESEARCH_TECHS[id];
    ui.input.techPlan = [...(ui.input.techPlan || []), {
      id,
      trigger: 'age',
      start: Math.max(0, Math.round(playhead)),
      triggerAge: def.age
    }];
    simulate();
    renderAll();
    scheduleSave();
    toast(`已添加${def.name}；前置未完成时会自动等待`);
  }

  function openTechMenu(anchor) {
    closePlusMenu();
    const menu = document.createElement('div');
    menu.className = 'plan-plus-menu plan-tech-menu';
    menu.id = 'planPlusMenu';
    menu.style.minWidth = '310px';
    const f = T.frameAt(result, playhead);
    const planned = new Set((ui.input.techPlan || []).map(item => item && item.id));
    const groups = T.RESEARCH_GROUPS || {};
    const groupKeys = T.RESEARCH_ACTIVE_GROUPS || Object.keys(groups).filter(type => !T.DEFERRED_RESEARCH_BUILDINGS || !T.DEFERRED_RESEARCH_BUILDINGS.has(type));
    const roman = ['', 'Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ'];
    const autoOn = ui.input.autoMilitaryUpgrades !== false;
    menu.innerHTML = `<div class="plan-plus-head">科技树 · 选择要加入计划的科技</div>` +
      (autoOn ? `<div class="plan-tech-menu-note">单位升级科技由军事计划的“升级…”勾选自动排入；如需手动添加，先关闭军事卡里的“升级科技自动排入”。</div>` : '') +
      groupKeys.map(type => {
        const ids = (groups[type] || []).filter(id => T.isTechActive(id)
          && (!autoOn || !T.isAutoQueueTech || !T.isAutoQueueTech(id)));
        if (!ids.length) return '';
        const groupOpen = ids.some(id => planned.has(id)) ? ' open' : '';
        return `<details class="plan-tech-group"${groupOpen}><summary class="plan-plus-group-head">${T.TECH_BUILDING_NAMES[type] || type}<span>${ids.length}</span></summary><div class="plan-tech-group-body">` +
          ids.map(id => {
            const def = T.RESEARCH_TECHS[id];
            if (!def) return '';
            const st = (f.techStates || {})[id] || {};
            const done = st.status === 'done' || !!(f.techs && f.techs[id]);
            const isPlanned = planned.has(id);
            const missing = (def.requires || []).filter(req => !(f.techs && f.techs[req]));
            const reqText = missing.length
              ? `<span class="plan-tech-req">需先研究${missing.map(req => (T.RESEARCH_TECHS[req] || {}).name || req).join('、')}</span>`
              : '';
            const state = done ? '已完成' : isPlanned ? '已加入计划' : '';
            const disabled = done || isPlanned;
            return `<button type="button" class="plan-tech-pick level-${def.level || 1}" data-tech-add="${id}" ${disabled ? 'disabled' : ''}>
              <span class="plan-tech-lv">${roman[def.level || 1]}</span>
              <span class="plan-tech-pick-name">${def.name}</span>
              <span class="plan-tech-pick-meta">${techCostLabel(def.cost)} · ${def.time}s · ${(T.AGE_NAMES || {})[def.age] || def.age}${def.effect ? ` · ${def.effect}` : ''}</span>
              ${reqText || state ? `<span class="plan-tech-pick-state">${reqText || state}</span>` : ''}
            </button>`;
          }).join('') + `</div></details>`;
      }).join('');
    document.body.appendChild(menu);
    menu.style.maxHeight = `${Math.max(260, window.innerHeight - 24)}px`;
    menu.style.overflowY = 'auto';
    const r = anchor.getBoundingClientRect();
    const mw = menu.offsetWidth || 340;
    const mh = menu.offsetHeight || 360;
    menu.style.left = `${Math.max(8, Math.min(window.innerWidth - mw - 10, r.left))}px`;
    menu.style.top = `${Math.max(8, Math.min(window.innerHeight - mh - 10, r.bottom + 4))}px`;
    menu.querySelectorAll('[data-tech-add]').forEach(btn => {
      btn.onclick = () => {
        addTechPlan(btn.dataset.techAdd);
        closePlusMenu();
      };
    });
    setTimeout(() => document.addEventListener('pointerdown', outsidePlus, { once: true }), 0);
  }

  function bindTechs() {
    const card = $('#planTechCard');
    if (!card) return;
    card.onchange = evt => {
      const field = evt.target.dataset.techField;
      const row = evt.target.closest('[data-tech-id]');
      if (!field || !row) return;
      const id = row.dataset.techId;
      const item = (ui.input.techPlan || []).find(x => x && x.id === id);
      if (!item) return;
      if (field === 'trigger') {
        item.trigger = ['time', 'age', 'ageup'].includes(evt.target.value) ? evt.target.value : 'age';
        if (item.trigger === 'time') item.start = Math.max(0, Math.round(playhead));
        if (item.trigger === 'ageup' && (!item.triggerAge || item.triggerAge === 'dark')) item.triggerAge = 'feudal';
        if (item.trigger === 'age' && !item.triggerAge) item.triggerAge = T.RESEARCH_TECHS[id].age;
      } else if (field === 'start') {
        item.start = Math.max(0, Math.round(Number(evt.target.value) || 0));
      } else if (field === 'triggerAge') {
        item.triggerAge = evt.target.value;
      }
      simulate();
      renderAll();
      scheduleSave();
    };
    card.onclick = evt => {
      const add = evt.target.closest('#planTechAdd');
      if (add) {
        openTechMenu(add);
        return;
      }
      const btn = evt.target.closest('[data-tech-action]');
      if (!btn) return;
      const id = btn.dataset.techId;
      const action = btn.dataset.techAction;
      const plan = [...(ui.input.techPlan || [])];
      const index = plan.findIndex(x => x && x.id === id);
      if (index < 0) return;
      if (action === 'remove') plan.splice(index, 1);
      else if (action === 'up' && index > 0) {
        const [item] = plan.splice(index, 1);
        plan.splice(index - 1, 0, item);
      } else if (action === 'down' && index < plan.length - 1) {
        const [item] = plan.splice(index, 1);
        plan.splice(index + 1, 0, item);
      } else return;
      ui.input.techPlan = plan;
      simulate();
      renderAll();
      scheduleSave();
    };
  }

  function plannedBuildingTime(type) {
    let best = null;
    Object.values(result.builds || {}).forEach(b => {
      if (!b || !b.def || T.buildTypeOf(b.def) !== type) return;
      (b.sites || []).forEach(site => {
        if (!site.done) return;
        const at = site.doneAt == null ? 0 : site.doneAt;
        if (best == null || at < best) best = at;
      });
    });
    return best;
  }

  function plannedAgeTime(age) {
    const need = T.AGE_RANK[age] || 1;
    const done = (result.events || [])
      .filter(e => e.kind === 'age_complete' && (T.AGE_RANK[e.age] || 1) >= need)
      .map(e => e.t);
    if (done.length) return Math.min(...done);
    return (T.AGE_RANK[result.age] || 1) >= need ? 0 : null;
  }

  function plannedTechTime(id) {
    const done = (result.events || []).filter(e => e.kind === 'tech_complete' && e.id === id).map(e => e.t);
    if (done.length) return Math.min(...done);
    return result.techs && result.techs[id] ? 0 : null;
  }

  function unitSecondsOf(def) {
    return T.unitTrainSeconds ? T.unitTrainSeconds(def, ui.input, (result && result.techs) || ui.input.techs) : (def && def.time) || 0;
  }

  function buildSecondsOf(def) {
    return T.buildingSeconds ? T.buildingSeconds(def, ui.input) : (def && def.time) || 0;
  }

  function militaryPlanGate(unit, qty, target, opts = {}) {
    const def = T.MILITARY_UNITS[unit];
    if (!def) return { ok: false, label: '未知兵种' };
    const n = Math.max(1, Math.min(50, Math.round(Number(qty) || 1)));
    const goal = Number(target);
    if (!Number.isFinite(goal) || goal <= 0) return { ok: false, label: '目标完成时刻无效' };
    const slots = Math.max(1, Number((result.techBuildings || {})[def.building] || 0));
    const trainTime = unitSecondsOf(def);
    const latest = goal - Math.ceil(n / slots) * trainTime;
    if (latest < 0) return { ok: false, label: `目标太早：${n} 个至少需要 ${Math.ceil(n / slots) * trainTime} 秒`, latest };
    const bname = T.TECH_BUILDING_NAMES[def.building] || def.building;
    const buildingAt = plannedBuildingTime(def.building);
    if (buildingAt == null) return { ok: false, label: `需先规划${bname}（模拟期内完成）`, latest };
    if (buildingAt > latest) return { ok: false, label: `${bname}完成于 ${fmtTime(buildingAt)}，晚于最晚开始 ${fmtTime(latest)}`, latest, buildingAt };
    if (def.age && def.age !== 'dark') {
      const ageAt = plannedAgeTime(def.age);
      const aname = T.AGE_NAMES[def.age] || def.age;
      if (ageAt == null) return { ok: false, label: `需先规划升${aname}时代`, latest, buildingAt };
      if (ageAt > latest) return { ok: false, label: `升${aname}完成于 ${fmtTime(ageAt)}，晚于最晚开始 ${fmtTime(latest)}`, latest, buildingAt, ageAt };
    }
    if (def.requiresTech && !opts.skipTech) {
      const techAt = plannedTechTime(def.requiresTech);
      const tname = (T.RESEARCH_TECHS[def.requiresTech] || {}).name || def.requiresTech;
      if (techAt == null) return { ok: false, label: `需先研究${tname}`, latest, buildingAt };
      if (techAt > latest) return { ok: false, label: `${tname}完成于 ${fmtTime(techAt)}，晚于最晚开始 ${fmtTime(latest)}`, latest, buildingAt, techAt };
    }
    return { ok: true, label: `可在 ${fmtTime(Math.max(0, latest))} 开始（${bname}已就绪）`, latest, buildingAt };
  }

  function militaryOrderGate(unit, start, end, opts = {}) {
    const def = T.MILITARY_UNITS[unit];
    if (!def) return { ok: false, label: '未知兵种' };
    const from = Number(start);
    const until = end == null ? null : Number(end);
    if (!Number.isFinite(from) || from < 0) return { ok: false, label: '开始时刻无效' };
    if (until != null && (!Number.isFinite(until) || until <= from)) {
      return { ok: false, label: '截止时刻必须晚于开始时刻' };
    }
    const horizon = Math.max(60, Number(ui.input.horizon) || 1200);
    if (from > horizon) return { ok: false, label: `开始时刻超出模拟终点 ${fmtTime(horizon)}` };
    const bname = T.TECH_BUILDING_NAMES[def.building] || def.building;
    const buildingAt = plannedBuildingTime(def.building);
    if (buildingAt == null) return { ok: false, label: `需先规划${bname}（模拟期内完成）`, buildingAt };
    if (def.age && def.age !== 'dark') {
      const ageAt = plannedAgeTime(def.age);
      const aname = T.AGE_NAMES[def.age] || def.age;
      if (ageAt == null) return { ok: false, label: `需先规划升${aname}时代`, buildingAt, ageAt };
    }
    if (def.requiresTech && !opts.skipTech) {
      const techAt = plannedTechTime(def.requiresTech);
      const tname = (T.RESEARCH_TECHS[def.requiresTech] || {}).name || def.requiresTech;
      if (techAt == null) return { ok: false, label: `需先研究${tname}`, buildingAt, techAt };
    }
    const waitBits = [];
    if (buildingAt > from) waitBits.push(`${bname}${fmtTime(buildingAt)} 完成`);
    if (def.age && def.age !== 'dark') {
      const ageAt = plannedAgeTime(def.age);
      const aname = T.AGE_NAMES[def.age] || def.age;
      if (ageAt != null && ageAt > from) waitBits.push(`${aname}${fmtTime(ageAt)} 到达`);
    }
    if (def.requiresTech && !opts.skipTech) {
      const techAt = plannedTechTime(def.requiresTech);
      const tname = (T.RESEARCH_TECHS[def.requiresTech] || {}).name || def.requiresTech;
      if (techAt != null && techAt > from) waitBits.push(`${tname}${fmtTime(techAt)} 完成`);
    }
    if (until != null && until > horizon) waitBits.push(`截止超出模拟终点 ${fmtTime(horizon)}`);
    const label = `订单从 ${fmtTime(from)} 开始${until == null ? '，不截止' : `，到 ${fmtTime(until)} 截止`}`
      + (waitBits.length ? `；开始后会等待：${waitBits.join('、')}` : '');
    return { ok: true, label, buildingAt, start: from, end: until };
  }

  function militaryTargetOnTime(sim, item) {
    if (!item || item.mode === 'order' || item.target == null) return true;
    const qty = Math.max(1, Math.round(Number(item.qty) || 1));
    const done = (sim.events || [])
      .filter(e => e.kind === 'unit_complete' && e.planId === item.id && e.unit === item.unit)
      .map(e => Number(e.t) || 0)
      .sort((a, b) => a - b);
    return done.length >= qty && done[qty - 1] <= Number(item.target);
  }

  function militaryCandidateFeasible(candidate) {
    const target = Number(candidate.target);
    const isOrder = candidate.mode === 'order';
    if (!isOrder && (!Number.isFinite(target) || target <= 0)) {
      return { ok: false, reason: '目标完成时刻无效' };
    }
    const oldPlan = ui.input.militaryPlan;
    const oldHorizon = ui.input.horizon;
    const probe = isOrder
      ? { ...candidate, id: '__probe', mode: 'order', qty: null, target: null, start: Number(candidate.start), end: candidate.end == null ? null : Number(candidate.end) }
      : { ...candidate, id: '__probe', qty: Math.max(1, Math.min(50, Math.round(Number(candidate.qty) || 1))), target };
    const targetBefore = new Map((oldPlan || [])
      .filter(item => item.mode !== 'order' && item.target != null)
      .map(item => [item.id, militaryTargetOnTime(result, item)]));
    ui.input.militaryPlan = [...(oldPlan || []), probe];
    const wantedHorizon = isOrder
      ? Math.max(Number(oldHorizon) || 1200, probe.start + 240, probe.end != null ? probe.end + 120 : probe.start + 480)
      : target + 120;
    if (wantedHorizon > ui.input.horizon) ui.input.horizon = wantedHorizon;
    simulate();
    const probeResult = result;
    const probeStarts = (probeResult.events || []).filter(e => e.kind === 'unit_start' && e.planId === probe.id);
    if (isOrder) {
      const brokenTarget = (oldPlan || []).find(item => item.mode !== 'order' && item.target != null
        && targetBefore.get(item.id) && !militaryTargetOnTime(probeResult, item));
      if (brokenTarget) {
        const reason = `订单会让目标批次「${(T.MILITARY_UNITS[brokenTarget.unit] || {}).name || brokenTarget.unit}」错过 ${fmtTime(brokenTarget.target)}`;
        ui.input.militaryPlan = oldPlan;
        ui.input.horizon = oldHorizon;
        simulate();
        return { ok: false, reason };
      }
      if (!probeStarts.length) {
        const at = T.frameAt(probeResult, Math.min(probeResult.horizon, probe.end == null ? probe.start + 120 : probe.end));
        const st = (at.unitStates || []).find(x => x.planId === probe.id);
        const reason = st && st.label ? st.label : '截止前没有空闲队列/资源';
        ui.input.militaryPlan = oldPlan;
        ui.input.horizon = oldHorizon;
        simulate();
        return { ok: false, reason };
      }
      const first = Math.min(...probeStarts.map(e => Number(e.t) || 0));
      ui.input.militaryPlan = oldPlan;
      ui.input.horizon = oldHorizon;
      simulate();
      return { ok: true, first, startCount: probeStarts.length, reason: '' };
    }
    const events = (probeResult.events || []).filter(e => e.kind === 'unit_complete' && e.planId === probe.id);
    const qty = probe.qty;
    const doneAt = events.length >= qty ? Math.max(...events.map(e => e.t)) : null;
    const at = T.frameAt(probeResult, Math.min(target, probeResult.horizon));
    const st = (at.unitStates || []).find(x => x.planId === probe.id);
    let reason = '无法在目标前完成';
    if (doneAt == null) {
      if (st && st.label) reason = st.label;
    } else if (doneAt > target) {
      reason = `预计 ${fmtTime(doneAt)} 完成，晚于目标 ${fmtTime(target)}`;
    }
    ui.input.militaryPlan = oldPlan;
    ui.input.horizon = oldHorizon;
    simulate();
    return { ok: doneAt != null && doneAt <= target, doneAt, reason };
  }

  function militaryFamilyById(id) {
    return (T.MILITARY_FAMILIES || []).find(f => f.id === id) || (T.MILITARY_FAMILIES || [])[0];
  }

  function militaryUpgradeSelection(familyId) {
    const fam = militaryFamilyById(familyId);
    if (!fam) return { fam: null, unit: 'militia', upgrades: [] };
    const boxes = [...document.querySelectorAll('#planMilUpgrades input[data-mil-upgrade]')]
      .filter(el => el.checked)
      .map(el => el.value);
    let highest = -1;
    fam.stages.forEach((st, i) => { if (st.tech && boxes.includes(st.tech)) highest = i; });
    const upgrades = highest > 0
      ? fam.stages.slice(1, highest + 1).map(st => st.tech).filter(Boolean)
      : [];
    return { fam, unit: fam.stages[Math.max(0, highest)].unit, upgrades };
  }

  // 保持“升级链前缀”语义：勾后置自动补前置；取消中间阶段时连带取消更高阶段。
  function syncMilitaryUpgradeChecks(changed) {
    const boxes = [...document.querySelectorAll('#planMilUpgrades input[data-mil-upgrade]')];
    const index = boxes.indexOf(changed);
    if (index < 0) return;
    const affected = changed.checked ? boxes.slice(0, index + 1) : boxes.slice(index);
    affected.forEach(box => { box.checked = changed.checked; });
  }

  function renderMilitaryUpgradeOptions() {
    const host = $('#planMilUpgrades');
    const sel = $('#planMilUnit');
    if (!host || !sel) return;
    const fam = militaryFamilyById(sel.value);
    if (!fam) { host.innerHTML = ''; return; }
    const boxes = fam.stages.slice(1)
      .filter(st => st.tech)
      .map(st => `<label class="plan-mil-upgrade"><input type="checkbox" data-mil-upgrade value="${st.tech}"> 升级${st.name}</label>`)
      .join('');
    host.innerHTML = `${boxes}<span class="plan-mil-upgrade-hint">可勾选后置阶段；勾选后置会自动补齐前置，取消中间阶段会同时取消更高阶段。系统会把对应升级排入科技计划并计入队列/资源。</span>`;
  }

  function militaryMode() {
    return $('#planMilMode')?.value === 'order' ? 'order' : 'target';
  }

  function updateMilitaryModeUI() {
    const mode = militaryMode();
    const targetFields = $('#planMilTargetFields');
    const orderFields = $('#planMilOrderFields');
    if (targetFields) targetFields.hidden = mode === 'order';
    if (orderFields) orderFields.hidden = mode !== 'order';
    const btn = $('#planMilAdd');
    if (btn) btn.textContent = mode === 'order' ? '＋ 添加持续订单' : '＋ 添加军事目标';
  }

  function militaryAddValues() {
    const sel = $('#planMilUnit');
    const familyId = (sel && sel.value) || 'militia';
    const picked = militaryUpgradeSelection(familyId);
    const mode = militaryMode();
    if (mode === 'order') {
      const startEl = $('#planMilStart');
      const endEl = $('#planMilEnd');
      const start = startEl ? parseClockText(startEl.value) : 300;
      const rawEnd = endEl ? String(endEl.value || '').trim() : '';
      const end = rawEnd ? parseClockText(rawEnd) : null;
      return { mode, family: familyId, unit: picked.unit, upgrades: picked.upgrades, qty: null, target: null, start, end };
    }
    const qtyEl = $('#planMilQty');
    const targetEl = $('#planMilTarget');
    const qty = Math.max(1, Math.min(50, Math.round(Number(qtyEl && qtyEl.value) || 3)));
    const target = targetEl ? parseClockText(targetEl.value) : 480;
    return { mode: 'target', family: familyId, unit: picked.unit, upgrades: picked.upgrades, qty, target };
  }

  function updateMilitaryAddGate() {
    const values = militaryAddValues();
    const autoOn = ui.input.autoMilitaryUpgrades !== false;
    const skipTech = autoOn && values.upgrades.length > 0;
    const gate = values.mode === 'order'
      ? militaryOrderGate(values.unit, values.start, values.end, { skipTech })
      : militaryPlanGate(values.unit, values.qty, values.target, { skipTech });
    const btn = $('#planMilAdd');
    const label = $('#planMilGate');
    if (btn) btn.disabled = !gate.ok;
    if (label) {
      label.textContent = gate.label;
      label.classList.toggle('ok', !!gate.ok);
    }
    return gate;
  }

  function addMilitaryUpgradeTechs(upgrades) {
    const plan = [...(ui.input.techPlan || [])];
    upgrades.forEach(id => {
      if (plan.some(item => item.id === id)) return;
      const def = T.RESEARCH_TECHS[id];
      if (!def) return;
      plan.push({ id, trigger: 'age', start: 0, triggerAge: def.age, autoUpgrade: true });
    });
    ui.input.techPlan = plan;
  }

  function syncAutoUpgradeTechs(enabled) {
    const plan = [...(ui.input.techPlan || [])];
    const upgrades = (ui.input.militaryPlan || []).flatMap(item => item.upgrades || []);
    if (enabled) {
      upgrades.forEach(id => {
        if (plan.some(item => item.id === id)) return;
        const def = T.RESEARCH_TECHS[id];
        if (!def) return;
        plan.push({ id, trigger: 'age', start: 0, triggerAge: def.age, autoUpgrade: true });
      });
    } else {
      const keep = new Set(upgrades);
      for (let i = plan.length - 1; i >= 0; i -= 1) {
        if (plan[i].autoUpgrade && keep.has(plan[i].id)) plan.splice(i, 1);
      }
    }
    ui.input.techPlan = plan;
  }

  function renderMilitary() {
    const card = $('#planMilitaryCard');
    if (!card) return;
    updateMilitaryModeUI();
    const f = T.frameAt(result, playhead);
    const plan = ui.input.militaryPlan || [];
    const states = f.unitStates || [];
    const buildings = f.techBuildings || {};
    const sel = $('#planMilUnit');
    if (sel && !sel.options.length) {
      const families = T.MILITARY_FAMILIES || [];
      const byBuilding = new Map();
      families.forEach(fam => {
        if (!byBuilding.has(fam.building)) byBuilding.set(fam.building, []);
        byBuilding.get(fam.building).push(fam);
      });
      const groups = T.MILITARY_GROUPS || [];
      sel.innerHTML = [...byBuilding.entries()].map(([building, fams]) => {
        const groupName = (groups.find(g => g.building === building) || {}).name || (T.TECH_BUILDING_NAMES[building] || building);
        const opts = fams.map(fam => {
          const base = T.MILITARY_UNITS[fam.stages[0].unit] || { time: 0, pop: 1 };
          return `<option value="${fam.id}">${fam.name} · ${unitSecondsOf(base)} 秒 · ${base.pop} 人口</option>`;
        }).join('');
        return `<optgroup label="${groupName}">${opts}</optgroup>`;
      }).join('');
      renderMilitaryUpgradeOptions();
    }
    const count = $('#planMilCount');
    if (count) {
      const unitBits = Object.entries(f.units || {}).filter(([, n]) => n > 0).map(([id, n]) => `${T.MILITARY_UNITS[id] ? T.MILITARY_UNITS[id].name : id} ${n}`);
      const buildingBits = (T.MILITARY_GROUPS || [])
        .map(g => `${g.name} ${buildings[g.building] || 0}`)
        .join(' · ');
      count.textContent = `${unitBits.length ? unitBits.join(' · ') : '军队 0'} · 军队人口 ${f.militaryPop || 0} · ${buildingBits}`;
    }
    updateMilitaryAddGate();
    const autoBox = $('#planMilAutoUpgrades');
    if (autoBox) autoBox.checked = ui.input.autoMilitaryUpgrades !== false;
    const list = $('#planMilList');
    if (!list) return;
    if (!plan.length) {
      const empty = militaryMode() === 'order'
        ? '还没有持续订单。选择兵种系后点击「＋ 添加持续订单」，输入开始时刻和可选截止时刻；系统会在空闲 site 上连续训练，目标批次始终优先。'
        : '还没有军事目标。选择兵种系后点击「＋ 添加军事目标」，输入需要几个、何时前完成；系统会反推最晚开始并自动排队。';
      list.innerHTML = `<div class="plan-mil-empty">${empty}</div>`;
      return;
    }
    list.innerHTML = plan.map((item, index) => {
      const isOrder = item.mode === 'order';
      const st = states.find(x => x.planId === item.id) || { status: 'ready', label: '等待模拟', cost: {} };
      const def = T.MILITARY_UNITS[item.unit] || { name: item.unit, time: 0, pop: 1, building: 'barracks', cost: {} };
      const fam = (T.MILITARY_FAMILIES || []).find(f => f.id === item.family || f.stages.some(st => st.unit === item.unit));
      const famName = fam ? fam.name : def.name;
      const upNames = (item.upgrades || []).map(id => (T.RESEARCH_TECHS[id] || {}).name || id).join(' / ');
      const cost = Object.keys(def.cost || {}).map(k => `${def.cost[k]} ${{ f: '食物', w: '木材', g: '黄金', s: '石头' }[k] || k}`).join(' + ');
      const bname = T.TECH_BUILDING_NAMES[def.building] || def.building;
      const qty = Math.max(1, Math.round(Number(item.qty) || st.qty || 1));
      const target = item.target == null ? '' : fmtTime(item.target);
      const start = isOrder ? (item.start == null ? 0 : item.start) : null;
      const end = isOrder ? item.end : null;
      const progress = isOrder ? (st.produced || 0) : null;
      const detail = isOrder
        ? `<span class="plan-mil-target">从 <input data-mil-field="start" type="text" value="${fmtTime(start)}" title="开始时刻"> 开始，到 <input data-mil-field="end" type="text" value="${end == null ? '' : fmtTime(end)}" placeholder="不截止" title="可选截止"> 截止 · 已训练 ${progress}</span>`
        : `<span class="plan-mil-target">目标 <input data-mil-field="qty" type="number" min="1" max="50" step="1" value="${qty}" title="需要几个"> 个，在 <input data-mil-field="target" type="text" value="${target}" placeholder="8:00" title="目标完成时刻"> 前完成</span>`;
      return `<div class="plan-mil-row ${isOrder ? 'is-order' : ''}" data-mil-id="${item.id}" data-mil-mode="${isOrder ? 'order' : 'target'}">
        <div class="plan-tech-order">${index + 1}</div>
        <div class="plan-mil-main"><b>${isOrder ? '订单 · ' : ''}${famName}${item.unit && fam && fam.stages[0].unit !== item.unit ? ` · ${def.name}` : ''}</b><span class="plan-mil-meta">${cost} · ${st.time || unitSecondsOf(def)} 秒 · ${def.pop} 人口 · ${bname}${upNames ? ` · 升级 ${upNames}` : ''}</span>
          ${detail}
        </div>
        <div class="plan-mil-state ${st.status}">${st.label}</div>
        <div class="plan-mil-actions"><button type="button" data-mil-action="remove" data-mil-id="${item.id}" title="移除">×</button></div>
      </div>`;
    }).join('');
  }

  function bindMilitary() {
    const card = $('#planMilitaryCard');
    if (!card) return;
    card.onclick = evt => {
      if (evt.target.closest('#planMilAdd')) {
        const plan = [...(ui.input.militaryPlan || [])];
        let index = plan.length + 1;
        let id = `mil${index}`;
        while (plan.some(item => item.id === id)) { index += 1; id = `mil${index}`; }
        const values = militaryAddValues();
        const { mode, family, unit, upgrades, qty, target, start, end } = values;
        const def = T.MILITARY_UNITS[unit] || T.MILITARY_UNITS.militia;
        const oldTechPlan = ui.input.techPlan;
        const autoOn = ui.input.autoMilitaryUpgrades !== false;
        if (autoOn && upgrades.length) {
          addMilitaryUpgradeTechs(upgrades);
          simulate();
        }
        const restoreTechs = () => { ui.input.techPlan = oldTechPlan; simulate(); };
        const gate = mode === 'order'
          ? militaryOrderGate(unit, start, end, { skipTech: autoOn && upgrades.length > 0 })
          : militaryPlanGate(unit, qty, target);
        if (!gate.ok) { restoreTechs(); toast(`不能添加：${gate.label}`); updateMilitaryAddGate(); return; }
        const feasible = militaryCandidateFeasible(mode === 'order'
          ? { mode: 'order', unit, start, end }
          : { mode: 'target', unit, qty, target });
        if (!feasible.ok) {
          restoreTechs();
          const label = document.querySelector('#planMilGate');
          if (label) { label.textContent = `不可行：${feasible.reason}`; label.classList.remove('ok'); }
          toast(`不能添加：${feasible.reason}`);
          return;
        }
        plan.push(mode === 'order'
          ? { id, mode: 'order', family, unit, upgrades, qty: null, target: null, start, end, trigger: 'time', triggerAge: def.age }
          : { id, mode: 'target', family, unit, upgrades, qty, target, start: 0, end: null, trigger: 'auto', triggerAge: def.age });
        ui.input.militaryPlan = plan;
        simulate();
        renderAll();
        scheduleSave();
        return;
      }
      const btn = evt.target.closest('[data-mil-action]');
      if (!btn) return;
      if (btn.dataset.milAction === 'remove') {
        ui.input.militaryPlan = (ui.input.militaryPlan || []).filter(item => item.id !== btn.dataset.milId);
        simulate();
        renderAll();
        scheduleSave();
      }
    };
    card.onchange = evt => {
      if (evt.target.id === 'planMilAutoUpgrades') {
        ui.input.autoMilitaryUpgrades = !!evt.target.checked;
        syncAutoUpgradeTechs(!!evt.target.checked);
        simulate();
        renderAll();
        scheduleSave();
        return;
      }
      if (evt.target.id === 'planMilMode') {
        updateMilitaryModeUI();
        updateMilitaryAddGate();
        return;
      }
      if (evt.target.id === 'planMilUnit') {
        renderMilitaryUpgradeOptions();
        updateMilitaryAddGate();
        return;
      }
      if (evt.target.dataset.milUpgrade !== undefined) {
        syncMilitaryUpgradeChecks(evt.target);
        updateMilitaryAddGate();
        return;
      }
      if (evt.target.dataset.milNew) {
        updateMilitaryAddGate();
        return;
      }
      const field = evt.target.dataset.milField;
      const row = evt.target.closest('[data-mil-id]');
      if (!field || !row) return;
      const item = (ui.input.militaryPlan || []).find(x => x.id === row.dataset.milId);
      if (!item) return;
      const isOrder = item.mode === 'order';
      const oldQty = item.qty;
      const oldTarget = item.target;
      const oldStart = item.start;
      const oldEnd = item.end;
      if (isOrder && field === 'start') item.start = parseClockText(evt.target.value);
      else if (isOrder && field === 'end') item.end = String(evt.target.value || '').trim() ? parseClockText(evt.target.value) : null;
      else if (field === 'qty') item.qty = clamp(Math.round(Number(evt.target.value) || 1), 1, 50);
      else if (field === 'target') item.target = parseClockText(evt.target.value);
      else return;
      const gate = isOrder
        ? militaryOrderGate(item.unit, item.start, item.end)
        : militaryPlanGate(item.unit, item.qty, item.target);
      if (!gate.ok) {
        item.qty = oldQty;
        item.target = oldTarget;
        item.start = oldStart;
        item.end = oldEnd;
        evt.target.value = field === 'start' ? fmtTime(oldStart)
          : field === 'end' ? (oldEnd == null ? '' : fmtTime(oldEnd))
            : field === 'qty' ? oldQty : (oldTarget == null ? '' : fmtTime(oldTarget));
        toast(`不能修改：${gate.label}`);
        updateMilitaryAddGate();
        return;
      }
      const feasible = militaryCandidateFeasible(isOrder
        ? { mode: 'order', unit: item.unit, start: item.start, end: item.end }
        : { mode: 'target', unit: item.unit, qty: item.qty, target: item.target });
      if (!feasible.ok) {
        item.qty = oldQty;
        item.target = oldTarget;
        item.start = oldStart;
        item.end = oldEnd;
        evt.target.value = field === 'start' ? fmtTime(oldStart)
          : field === 'end' ? (oldEnd == null ? '' : fmtTime(oldEnd))
            : field === 'qty' ? oldQty : (oldTarget == null ? '' : fmtTime(oldTarget));
        toast(`不能修改：${feasible.reason}`);
        updateMilitaryAddGate();
        return;
      }
      simulate();
      renderAll();
      scheduleSave();
    };
  }

  function renderBuilds() {
    const wrap = $('#planBuilds');
    if (!wrap) return;
    const f = T.frameAt(result, playhead);
    const builds = ui.input.builds || [];
    const visibleBuilds = builds.filter(b => b.visible !== false && !b.auto);
    const sources = ['build', 'meat', 'berries', 'farm', 'wood', 'gold', 'stone']
      .filter(id => id === 'build' || ['farm', 'wood', 'gold', 'stone'].includes(id)
        || (ui.input.pools[id] && ui.input.pools[id].enabled));
    const returnPools = sources;
    const autoRules = [
      ['house', '3 村先造房屋'],
      ['lumber', '首个伐木农造伐木场'],
      ['mill', '首个果农造磨坊'],
      ['gold', '首个金农造矿场'],
      ['stone', '首个石农造矿场']
    ];
    const addBar = `<div class="plan-build-addbar"><button type="button" class="plan-build-add" data-build-add>＋ 添加计划</button><span>全建筑库 · 经济 / 军事 / 防御 / 科技 / 水上 / 文明专属</span></div>`;
    wrap.innerHTML = addBar + visibleBuilds.map(b => {
      const st = (f.builds || {})[b.id] || {};
      const qty = st.qty || b.qty || 1;
      const done = st.sitesDone || 0;
      let status = '未启用';
      let statusClass = '';
      if (b.enabled) {
        if (st.rejected) {
          status = `计划被拒绝 · ${st.rejectedReason || '条件未满足'}`;
          statusClass = 'blocked';
        } else if (st.status === 'blocked') {
          status = st.blockedReason || '资源不足，暂不能开工';
          statusClass = 'blocked';
        } else if (st.status === 'done') {
          status = `已完成 ${done}/${qty}${st.doneAt != null ? ` · ${fmtTime(st.doneAt)}` : ''}`;
          statusClass = 'done';
        } else if (st.status === 'building') {
          status = st.builders
            ? `建造中 ${done}/${qty} · ${Math.round((st.progress || 0) * 100)}% · ${st.builders} 工`
            : `等待施工 · 建造池暂无村民`;
          statusClass = 'building';
        } else {
          const trigger = b.trigger === 'age'
            ? `到达${AGE_LABELS[b.triggerAge || b.age] || b.triggerAge || b.age}时代`
            : b.trigger === 'ageup'
              ? `点下升级${AGE_LABELS[b.triggerAge || 'feudal'] || b.triggerAge || '封建'}时代`
              : `指定时刻 ${fmtTime(b.start)}`;
          status = `${st.waitingTrigger ? '等待触发' : '等待开工'} · ${trigger}${st.builders ? ` · 建造池 ${st.builders} 工` : ''}`;
        }
      }
      const triggerMode = ['age', 'ageup'].includes(b.trigger) ? b.trigger : 'time';
      const ageOptions = AGE_ORDER
        .filter(a => triggerMode !== 'ageup' || a !== 'dark')
        .map(a => `<option value="${a}" ${(b.triggerAge || b.age || 'feudal') === a ? 'selected' : ''}>${AGE_LABELS[a]}</option>`)
        .join('');
      const triggerField = triggerMode === 'time'
        ? `<label class="plan-build-field">开始时刻<input type="number" min="0" max="3600" step="5" value="${b.start}" data-build-field="start"></label>`
        : `<label class="plan-build-field">时代<select data-build-field="triggerAge">${ageOptions}</select></label>`;
      return `<div class="plan-build-row ${b.enabled ? 'on' : ''}" data-build-id="${b.id}">
        <div class="plan-build-main">
          <label><input type="checkbox" data-build-field="enabled" ${b.enabled ? 'checked' : ''}> ${b.name}
            <span class="plan-build-age">${AGE_LABELS[b.age] || b.age}${b.requires && b.requires.length ? ` · 前置 ${b.requires.map(id => (builds.find(x => x.id === id) || { name: id }).name).join('/')}` : ''}</span>
            ${buildTagHtml(b)}
          </label>
          <span class="plan-build-meta">${buildCostText(b.cost)} · ${buildSecondsOf(b)} 秒 · ${buildReturnText(b)}${b.hint ? ` · ${b.hint}` : ''}</span>
        </div>
        <label class="plan-build-field">触发
          <select data-build-field="trigger">
            <option value="time" ${triggerMode === 'time' ? 'selected' : ''}>指定时刻</option>
            <option value="age" ${triggerMode === 'age' ? 'selected' : ''}>到达时代</option>
            <option value="ageup" ${triggerMode === 'ageup' ? 'selected' : ''}>点下升级</option>
          </select>
        </label>
        ${triggerField}
        <label class="plan-build-field">来源<select data-build-field="from">${sources.map(id => `<option value="${id}" ${id === b.from ? 'selected' : ''}>${id === 'build' ? '建筑池（待命）' : poolShort(id)}</option>`).join('')}</select></label>
        <label class="plan-build-field">建造人数<input type="number" min="0" max="10" step="1" value="${b.count}" data-build-field="count"></label>
        <label class="plan-build-field">数量<input type="number" min="1" max="10" step="1" value="${b.qty || 1}" data-build-field="qty"></label>
        <label class="plan-build-field">完成去向
          <select data-build-field="returnTarget">
            <option value="auto" ${b.returnTarget === 'auto' ? 'selected' : ''}>自动</option>
            <option value="source" ${b.returnTarget === 'source' ? 'selected' : ''}>回原池</option>
            ${returnPools.map(id => `<option value="${id}" ${b.returnTarget === id ? 'selected' : ''}>${id === 'build' ? '建筑池（待命）' : poolShort(id)}</option>`).join('')}
          </select>
        </label>
        <button type="button" class="plan-build-del" data-build-action="delete" title="删除该计划">×</button>
        <div class="plan-build-status ${statusClass}">${status}</div>
      </div>`;
    }).join('') +
      `<div class="plan-auto-rules"><b>自动规则</b>${autoRules.map(([key, label]) =>
        `<label><input type="checkbox" data-auto-key="${key}" ${ui.autoCancel && ui.autoCancel[key] ? '' : 'checked'}> ${label}</label>`).join('')}
        ${Object.entries(AUTO_BUILD_MAP).map(([key, spec]) => {
          if (ui.autoCancel && ui.autoCancel[key]) return '';
          const b = (ui.input.builds || []).find(x => x.id === spec.id);
          const st = b && result && result.builds && result.builds[b.id];
          if (!st || !st.blocked || !st.blockedReason) return '';
          return `<span class="plan-auto-note">自动${autoRules.find(r => r[0] === key)?.[1] || spec.id}：${st.blockedReason}</span>`;
        }).join('')}</div>`;
  }

  function nextPlanId(baseId) {
    const ids = new Set((ui.input.builds || []).map(b => b.id));
    if (!ids.has(baseId)) return baseId;
    let n = 2;
    while (ids.has(`${baseId}-${n}`)) n += 1;
    return `${baseId}-${n}`;
  }

  function addBuildPlan(baseId) {
    const base = (T.DEFAULT_BUILDS || []).find(b => b.id === baseId);
    if (!base) return;
    const plan = {
      ...base,
      id: nextPlanId(baseId),
      cost: { ...base.cost },
      requires: [...(base.requires || [])],
      enabled: false,
      visible: true,
      trigger: 'time',
      start: Math.max(0, Math.round(playhead)),
      count: 1,
      qty: 1
    };
    ui.input.builds = (ui.input.builds || []).concat(plan);
    simulate();
    renderAll();
    toast(`已添加${base.name}计划`);
  }

  function availableBuildsAt(time) {
    const ages = ui.input.ages || {};
    const completed = new Set();
    Object.values(result.builds || {}).forEach(b => {
      if (b && b.status === 'done' && (b.doneAt == null || b.doneAt <= time)) {
        completed.add(b.name);
      }
    });
    const defs = T.DEFAULT_BUILDS || [];
    return defs.filter(b => {
      if (b.auto || b.configOnly || b.upgrade || b.special || b.unsupported) return false;
      if (b.age && b.age !== 'dark') {
        const at = ages[b.age];
        if (at == null || time < at) return false;
      }
      const requires = b.requires || [];
      if (requires.some(id => {
        const req = defs.find(x => x.id === id);
        return req && !completed.has(req.name);
      })) return false;
      return true;
    });
  }

  function createIdleBuildPlan(time, baseId, count = 1) {
    const base = (T.DEFAULT_BUILDS || []).find(b => b.id === baseId);
    if (!base) return;
    const workers = clamp(Math.round(Number(count) || 1), 1, 50);
    const plan = {
      ...base,
      id: nextPlanId(baseId),
      cost: { ...base.cost },
      requires: [...(base.requires || [])],
      enabled: true,
      visible: true,
      trigger: 'time',
      start: Math.max(0, Math.round(time)),
      from: 'build',
      count: workers,
      qty: 1,
      returnTarget: 'auto',
      paused: false,
      tcLocked: false,
      auto: false
    };
    ui.input.builds = (ui.input.builds || []).concat(plan);
    simulate();
    renderAll();
    if (!$('#planAllocOverlay').hidden) closeAllocModal();
    toast(`建筑池闲置村民 → 建造${base.name}`);
  }

  function activeBuildsAt(time) {
    const f = T.frameAt(result, time);
    return Object.entries(f.builds || {}).map(([id, st]) => {
      const plan = (ui.input.builds || []).find(b => b.id === id);
      return { id, st, plan };
    }).filter(x => x.plan && x.st && x.st.startedAt != null
      && x.st.startedAt <= time && x.st.status !== 'done');
  }

  function addWorkersToActiveBuild(id, count, time) {
    const plan = (ui.input.builds || []).find(b => b.id === id);
    const st = (T.frameAt(result, time).builds || {})[id];
    if (!plan || !st) return;
    const n = clamp(Math.round(Number(count) || 1), 1, 50);
    plan.enabled = true;
    plan.paused = false;
    plan.count = Math.max(Number(plan.count) || 0, (st.builders || 0) + n);
    addMove(time, 'build', T.buildPoolOf(id), n);
    simulate();
    renderAll();
    closePlusMenu();
    toast(`已向${plan.name}增派 ${n} 名施工村民`);
  }

  function cancelActiveBuild(id) {
    const plan = (ui.input.builds || []).find(b => b.id === id);
    if (!plan) return;
    const pool = T.buildPoolOf(id);
    ui.input.moves = (ui.input.moves || []).filter(m => m.from !== pool && m.to !== pool);
    ui.autoCancel = ui.autoCancel || {};
    for (const [key, spec] of Object.entries(AUTO_BUILD_MAP || {})) {
      if (spec.id === id) ui.autoCancel[key] = true;
    }
    ui.input.builds = (ui.input.builds || []).filter(b => b.id !== id);
    simulate();
    renderAll();
    closePlusMenu();
    toast(`已取消${plan.name}的建筑计划`);
  }

  function openIdleBuildMenu(anchor, time, maxCount = 1) {
    const options = availableBuildsAt(time);
    const active = activeBuildsAt(time);
    const economic = options.filter(b => b.kind !== 'military');
    const military = options.filter(b => b.kind === 'military');
    const limit = Math.max(1, Math.round(Number(maxCount) || 1));
    closePlusMenu();
    const menu = document.createElement('div');
    menu.className = 'plan-plus-menu';
    menu.id = 'planPlusMenu';
    menu.innerHTML = `<div class="plan-plus-head">${fmtTime(time)} · 建筑池闲置村民</div>
      <div class="plan-plus-tabs">
        <button type="button" data-idle-tab="economic" class="active">经济建筑 <i>${economic.length}</i></button>
        <button type="button" data-idle-tab="military">军事建筑 <i>${military.length}</i></button>
        <button type="button" data-idle-tab="active">在建建筑 <i>${active.length}</i></button>
      </div>
      <label class="plan-plus-count">派出 <input id="planIdleCount" type="number" min="1" max="${limit}" value="1"> / ${limit} 人</label>
      <div class="plan-plus-body" id="planIdleBody"></div>`;
    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    menu.style.left = `${Math.min(window.innerWidth - 290, Math.max(8, r.left))}px`;
    menu.style.top = `${Math.min(window.innerHeight - 390, r.bottom + 4)}px`;

    const body = menu.querySelector('#planIdleBody');
    const input = menu.querySelector('#planIdleCount');
    const countNow = () => clamp(Math.round(Number(input.value) || 1), 1, limit);

    function bindBuildButtons() {
      body.querySelectorAll('[data-idle-build]').forEach(btn => {
        btn.onclick = () => {
          const id = btn.dataset.idleBuild;
          const n = countNow();
          // 若从调配弹窗的“闲”进入，必须先把当前草稿入账，
          // 否则 createIdleBuildPlan 关闭弹窗时会把“1 人 → 建筑池”丢掉。
          const fromDraft = allocDraftTime != null;
          closePlusMenu();
          if (fromDraft) saveAllocModal();
          createIdleBuildPlan(time, id, n);
        };
      });
    }

    function renderTab(tab) {
      menu.querySelectorAll('[data-idle-tab]').forEach(b => b.classList.toggle('active', b.dataset.idleTab === tab));
      if (tab === 'active') {
        body.innerHTML = active.length ? active.map(({ id, st, plan }) => {
          const qty = st.qty || plan.qty || 1;
          const status = st.status === 'blocked'
            ? (st.blockedReason || '等待条件')
            : st.status === 'building'
              ? `建造中 ${Math.round((st.progress || 0) * 100)}%`
              : '等待开工';
          return `<div class="plan-idle-active">
            <div class="plan-idle-active-head"><b>${plan.name}</b><span>${st.sitesDone || 0}/${qty}</span></div>
            <div class="plan-idle-meta">${status} · ${st.builders || 0} 工${st.tcLocked ? ' · TC 锁定' : ''}</div>
            <div class="plan-idle-actions">
              <button type="button" data-active-add="${id}">增派 ${countNow()} 人</button>
              <button type="button" data-active-cancel="${id}">取消建造</button>
            </div>
          </div>`;
        }).join('') : `<div class="plan-plus-empty">当前没有已开工的建筑计划</div>`;
        body.querySelectorAll('[data-active-add]').forEach(btn => {
          btn.onclick = () => addWorkersToActiveBuild(btn.dataset.activeAdd, countNow(), time);
        });
        body.querySelectorAll('[data-active-cancel]').forEach(btn => {
          btn.onclick = () => cancelActiveBuild(btn.dataset.activeCancel);
        });
        return;
      }
      const list = tab === 'military' ? military : economic;
      body.innerHTML = list.length ? list.map(b => `<button type="button" data-idle-build="${b.id}">
          <b>${b.name}</b> · ${AGE_LABELS[b.age] || b.age} · ${buildCostText(b.cost)} · ${buildSecondsOf(b)}s
          ${buildTagHtml(b)}
        </button>`).join('') : `<div class="plan-plus-empty">当前没有可用的${tab === 'military' ? '军事' : '经济'}建筑</div>`;
      bindBuildButtons();
    }

    menu.querySelectorAll('[data-idle-tab]').forEach(btn => {
      btn.onclick = () => renderTab(btn.dataset.idleTab);
    });
    // 切换页签时保持人数输入值，增派按钮文案随输入更新
    input.addEventListener('input', () => {
      if (menu.querySelector('[data-idle-tab="active"]').classList.contains('active')) renderTab('active');
    });
    renderTab('economic');
    setTimeout(() => document.addEventListener('pointerdown', outsidePlus, { once: true }), 0);
  }

  function openBuildPicker(anchor) {
    closePlusMenu();
    const menu = document.createElement('div');
    menu.className = 'plan-plus-menu plan-picker-menu';
    menu.id = 'planPlusMenu';
    const options = (T.DEFAULT_BUILDS || []).filter(b => !b.auto);
    const regular = options.filter(b => !b.unique);
    const groups = [];
    BUILD_CATEGORY_ORDER.forEach(cat => {
      const list = regular.filter(b => buildCategory(b) === cat)
        .sort((a, b) => AGE_ORDER.indexOf(a.age) - AGE_ORDER.indexOf(b.age) || a.name.localeCompare(b.name, 'zh-CN'));
      if (list.length) groups.push({ label: BUILD_CATEGORY_LABELS[cat], items: list });
    });
    const unique = options.filter(b => b.unique)
      .sort((a, b) => AGE_ORDER.indexOf(a.age) - AGE_ORDER.indexOf(b.age) || a.name.localeCompare(b.name, 'zh-CN'));
    if (unique.length) groups.push({ label: '文明专属建筑', items: unique });
    const body = groups.map(group => `<div class="plan-plus-group">
      <div class="plan-plus-group-head">${group.label} <i>${group.items.length}</i></div>
      ${group.items.map(b => {
        const selectable = !b.upgrade && !b.special && !b.unsupported;
        const hint = b.hint || (b.upgrade ? '升级建筑，暂需科技系统' : '特殊建筑，暂不进入普通计划');
        return `<button type="button" class="plan-plus-option" data-add-build="${b.id}" ${selectable ? '' : 'disabled'} title="${hint}">
          <b>${b.name}</b><span>${AGE_LABELS[b.age] || b.age} · ${buildCostText(b.cost)} · ${buildSecondsOf(b)}s</span>
          ${buildTagHtml(b)}${selectable ? '' : `<span class="plan-option-hint">${hint}</span>`}
        </button>`;
      }).join('')}
    </div>`).join('');
    menu.innerHTML = `<div class="plan-plus-head">添加建筑计划 <span>${options.length} 项建筑</span></div><div class="plan-plus-scroll">${body}</div>`;
    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - 340);
    const maxTop = Math.max(8, window.innerHeight - 470);
    menu.style.left = `${Math.min(maxLeft, Math.max(8, r.left))}px`;
    menu.style.top = `${Math.min(maxTop, Math.max(8, r.bottom + 4))}px`;
    menu.querySelectorAll('[data-add-build]:not(:disabled)').forEach(btn => {
      btn.onclick = () => {
        const id = btn.dataset.addBuild;
        closePlusMenu();
        addBuildPlan(id);
      };
    });
    setTimeout(() => document.addEventListener('pointerdown', outsidePlus, { once: true }), 0);
  }

  function withdrawBuildPlan(id) {
    const b = (ui.input.builds || []).find(x => x.id === id);
    const st = (result.builds || {})[id];
    const n = Math.max(0, Math.round((st && st.builders) || 0));
    if (!b || !n) {
      toast('该计划当前没有施工村民');
      return;
    }
    ui.input.moves = (ui.input.moves || []).concat({
      t: Math.round(playhead),
      from: T.buildPoolOf(id),
      to: 'build',
      count: n,
      note: 'withdraw'
    });
    b.count = 0;
    simulate();
    renderAll();
    toast(`已从${b.name}撤回 ${n} 名施工村民到建筑池待命`);
  }

  function bindBuilds() {
    const wrap = $('#planBuilds');
    if (!wrap) return;
    wrap.addEventListener('change', evt => {
      const autoKey = evt.target.dataset.autoKey;
      if (autoKey) {
        ui.autoCancel = ui.autoCancel || {};
        ui.autoCancel[autoKey] = !evt.target.checked;
        if (evt.target.checked) {
          const spec = AUTO_BUILD_MAP[autoKey];
          const ab = spec && (ui.input.builds || []).find(x => x.id === spec.id);
          if (ab) { ab.paused = false; ab.tcLocked = false; }
        }
        simulate();
        renderAll();
        toast(`${autoKey === 'house' ? '自动房屋' : '自动建造'}已${evt.target.checked ? '启用' : '取消'}`);
        return;
      }
      const field = evt.target.dataset.buildField;
      const row = evt.target.closest('[data-build-id]');
      if (!field || !row) return;
      const b = (ui.input.builds || []).find(x => x.id === row.dataset.buildId);
      if (!b) return;
      if (field === 'enabled') b.enabled = !!evt.target.checked;
      else if (field === 'start') b.start = Math.max(0, Math.round(Number(evt.target.value) || 0));
      else if (field === 'count') {
        b.count = Math.max(0, Math.min(10, Math.round(Number(evt.target.value) || 0)));
        if (b.count > 0) { b.paused = false; b.tcLocked = false; }
      }
      else if (field === 'qty') b.qty = Math.max(1, Math.min(10, Math.round(Number(evt.target.value) || 1)));
      else if (field === 'from') b.from = evt.target.value;
      else if (field === 'age') b.age = evt.target.value;
      else if (field === 'triggerAge') b.triggerAge = evt.target.value;
      else if (field === 'trigger') {
        b.trigger = ['age', 'ageup'].includes(evt.target.value) ? evt.target.value : 'time';
        if (b.trigger === 'ageup' && (!b.triggerAge || b.triggerAge === 'dark')) b.triggerAge = 'feudal';
        if (b.trigger === 'age' && !b.triggerAge) b.triggerAge = b.age || 'feudal';
      }
      else if (field === 'returnTarget') b.returnTarget = evt.target.value;
      simulate();
      renderAll();
    });
    wrap.addEventListener('click', evt => {
      const add = evt.target.closest('[data-build-add]');
      if (add) { openBuildPicker(add); return; }
      const del = evt.target.closest('[data-build-action="delete"]');
      if (!del) return;
      const row = del.closest('[data-build-id]');
      if (!row) return;
      const id = row.dataset.buildId;
      ui.input.builds = (ui.input.builds || []).filter(x => x.id !== id);
      simulate();
      renderAll();
      toast('已删除该建筑计划');
    });
  }

  function renderWarnings() {
    const wrap = $('#planWarnings');
    if (!wrap) return;
    const f = T.frameAt(result, playhead);
    const idleNow = f.idle || 0;
    const idleEvent = (result.events || [])
      .filter(e => e.kind === 'idle' && e.t <= playhead)
      .slice(-1)[0];
    const list = (result.warnings || []).slice(0, 5);
    if (!list.length && !idleNow) {
      wrap.innerHTML = '<span class="plan-ok">当前方案没有触发资源/人口异常。</span>';
      return;
    }
    let html = '';
    if (idleNow || idleEvent) {
      const parts = Object.keys(f.idlePools || {})
        .filter(id => f.idlePools[id] > 0)
        .map(id => `${poolName(id)} ${f.idlePools[id]}`)
        .join('、');
      html += `<div class="plan-warn idle"><b>${fmtTime(playhead)}</b><span>闲置 ${idleNow} 人${parts ? `：${parts}` : ''}。资源耗尽后村民留在食物池，无产出；可拖到其它资源池。</span></div>`;
    }
    html += list.map(w => `<div class="plan-warn">
      <b>${fmtTime(w.t)}</b>
      <span>${w.title}：${w.detail}</span>
    </div>`).join('');
    wrap.innerHTML = html;
  }

  function curveWidth() {
    const wrap = $('#planCurve');
    return Math.max(440, Math.min(920, ((wrap && wrap.clientWidth) || 920) - 24));
  }

  function renderCurve() {
    const wrap = $('#planCurve');
    if (!wrap) return;
    const end = viewEnd();
    const W = curveWidth(), H = 230, L = 54, R = 18, TOP = 18, BOT = 28;
    let max = 100;
    for (let t = 0; t <= end; t += 5) {
      const f = T.frameAt(result, t);
      ['food', 'wood', 'gold', 'stone'].forEach(k => { if (f.stock[k] > max) max = f.stock[k]; });
    }
    max = niceCeil(max * 1.08, max > 2000 ? 500 : max > 1000 ? 250 : 100);
    const x = t => L + (t / end) * (W - L - R);
    const y = v => TOP + (1 - v / max) * (H - TOP - BOT);
    curveMeta = { end, W, H, L, R, TOP, BOT, max };
    let grid = '';
    for (let i = 0; i <= 4; i++) {
      const v = max * i / 4;
      const yy = y(v);
      grid += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" class="plan-gridline"/>`;
      grid += `<text x="${L - 8}" y="${yy + 3}" text-anchor="end" class="plan-axis">${fmt(v)}</text>`;
    }
    const step = end <= 360 ? 60 : 120;
    for (let t = 0; t <= end; t += step) {
      grid += `<line x1="${x(t)}" x2="${x(t)}" y1="${TOP}" y2="${H - BOT}" class="plan-gridline v"/>`;
      grid += `<text x="${x(t)}" y="${H - 9}" text-anchor="middle" class="plan-axis">${t ? (t / 60) + 'm' : '0'}</text>`;
    }
    const paths = ['food', 'wood', 'gold', 'stone'].map(k => {
      const pts = [];
      for (let t = 0; t <= end; t += 5) {
        const f = T.frameAt(result, t);
        pts.push(`${x(t).toFixed(1)},${y(f.stock[k]).toFixed(1)}`);
      }
      return `<polyline data-res="${k}" points="${pts.join(' ')}" fill="none" stroke="${RES_COLORS[k]}" stroke-width="1.8" opacity="0.9"/>`;
    }).join('');
    const ageWins = ageWindows().filter(w => !w.waiting);
    const ageBand = ageWins.map(w =>
      `<rect class="plan-age-curve-band" x="${x(w.start).toFixed(1)}" y="${TOP}" width="${Math.max(2, x(w.end) - x(w.start)).toFixed(1)}" height="${H - TOP - BOT}"/>
       <text class="plan-age-curve-label" x="${(x(w.start) + 3).toFixed(1)}" y="${TOP + 10}">🏰 ${AGE_LABELS[w.age]}</text>`).join('');
    const markerAge = ageEarliestAge || (result && T.NEXT_AGE[result.age]);
    const ageMarker = ageEarliest != null
      ? `<g class="plan-age-curve-marker" data-age-at="${ageEarliest}" data-age-scheduled="0" style="${ageMarkerVisible() ? '' : 'display:none'}">
          <line x1="${x(ageEarliest).toFixed(1)}" x2="${x(ageEarliest).toFixed(1)}" y1="${TOP}" y2="${H - BOT}"/>
          <rect x="${(x(ageEarliest) - 32).toFixed(1)}" y="${TOP + 2}" width="64" height="15" rx="2"/>
          <text x="${x(ageEarliest).toFixed(1)}" y="${TOP + 13}" text-anchor="middle">🏰 升${AGE_LABELS[markerAge] || markerAge}</text>
          <title>最早 ${fmtTime(ageEarliest)}：${ageCostText(markerAge)} 且 TC 空闲，点击安排升${AGE_LABELS[markerAge] || markerAge}</title>
        </g>`
      : '';
    wrap.innerHTML = `<svg id="planCurveSvg" viewBox="0 0 ${W} ${H}" role="img" aria-label="资源曲线">
      ${grid}${ageBand}${paths}
      <line id="planCurveHover" x1="${L}" x2="${L}" y1="${TOP}" y2="${H - BOT}" class="plan-curve-hover"/>
      <line id="planCurveHead" x1="${x(playhead)}" x2="${x(playhead)}" y1="${TOP}" y2="${H - BOT}" class="plan-curve-head"/>
      <rect id="planCurveHit" x="${L}" y="${TOP}" width="${W - L - R}" height="${H - TOP - BOT}" fill="transparent"/>
      ${ageMarker}
    </svg>
    <div class="plan-curve-legend">${['food', 'wood', 'gold', 'stone'].map(k => `<span><i style="background:${RES_COLORS[k]}"></i>${RES_NAMES[k]}</span>`).join('')}<span class="plan-muted">点击/拖动曲线移动播放头</span></div>`;
    bindCurve();
    $$('.plan-age-curve-marker', wrap).forEach(g => {
      g.addEventListener('click', evt => {
        evt.stopPropagation();
        openPlusMenu(Number(g.dataset.ageAt), g.querySelector('rect') || g);
      });
    });
  }

  function renderAllocTags() {
    const rail = $('#planAllocTags');
    if (!rail) return;
    const headH = $('.plan-head') ? $('.plan-head').offsetHeight : 34;
    const board = $('#planBoard');
    const times = Array.from(new Set([
      ...(ui.moveRows || []),
      ...(ui.input.moves || []).map(m => m.t)
    ].map(Number).filter(t => isFinite(t) && t >= 0))).sort((a, b) => a - b);
    rail.style.height = `${Math.max(160, headH + (board ? board.offsetHeight : 0))}px`;
    rail.innerHTML = `<div class="plan-alloc-tags-head">调配事件</div>` + (times.length
      ? times.map(t => `<button type="button" class="plan-alloc-tag" data-alloc-tag="${t}" style="top:${headH + t * PX_PER_SEC}px" title="打开 ${fmtTime(t)} 的调配弹窗">◆ ${fmtTime(t)}</button>`).join('')
      : '<div class="plan-alloc-empty">点击左侧“+”<br>插入调配事件</div>');
    $$('[data-alloc-tag]', rail).forEach(btn => {
      btn.onclick = evt => {
        evt.stopPropagation();
        openAllocModal(Number(btn.dataset.allocTag));
      };
    });
  }

  function renderAll() {
    renderBoard();
    renderAllocTags();
    renderSummary();
    renderFarmCard();
    renderMoves();
    renderBuilds();
    renderTechs();
    renderMilitary();
    renderBuildChart();
    renderMilitaryGantt();
    renderSelectionBar();
    renderWarnings();
    renderCurve();
    syncSettings();
    updatePlayheadUI();
  }

  function renderBuildChart() {
    const wrap = $('#planBuildChart');
    if (!wrap || !result) return;
    const techEvents = (result.events || []).filter(e => e.kind === 'tech_start');
    const techDone = new Set((result.events || []).filter(e => e.kind === 'tech_complete').map(e => e.tech));
    const techEnd = techEvents.reduce((m, e) => Math.max(m, Number(e.end ?? e.t) || 0), 0);
    const end = Math.max(60, Math.round(ui.boardEnd || 0), techEnd);
    const W = Math.max(420, Math.round(wrap.clientWidth || 820));
    const H = Math.min(460, Math.max(180, end * 1.35));
    const L = 42, R = 12, TOP = 12, BOT = 22;
    const entries = [];
    Object.entries(result.builds || {}).forEach(([id, b]) => {
      const plan = (ui.input.builds || []).find(x => x.id === id) || {};
      (b.sites || []).forEach((s, i) => {
        if (s.startedAt == null) return;
        const start = Math.max(0, Math.round(s.startedAt));
        const workers = Math.max(1, Math.round(s.builders || 1));
        const speed = T.buildSpeed ? T.buildSpeed(workers) : 1;
        let finish = s.doneAt != null ? Math.round(s.doneAt) : Math.round(start + (plan.time || buildSecondsOf(b.def || b) || 35) / speed);
        finish = Math.max(start + 1, Math.min(end, finish));
        entries.push({
          id, name: b.name || plan.name || id, site: i + 1, qty: b.qty || 1,
          start, end: finish, workers, workersAtEnd: s.builders || 0,
          done: s.done === true, planTime: plan.time || buildSecondsOf(b.def || b) || 35
        });
      });
    });
    techEvents.forEach(e => {
      const start = Math.max(0, Math.round(Number(e.start ?? e.t) || 0));
      let finish = Math.round(Number(e.end) || start + 1);
      finish = Math.max(start + 1, Math.min(end, finish));
      entries.push({
        kind: 'tech', id: 'tech:' + e.tech, name: e.name || e.tech,
        site: 0, qty: 1, start, end: finish, workers: 0,
        done: techDone.has(e.tech), building: e.building || ''
      });
    });
    if (!entries.length) {
      wrap.innerHTML = '<div class="plan-hint">尚无施工或研究记录。启用建筑/科技计划并开始后，这里会显示建筑与科技的时间条。</div>';
      const info = $('#planBuildChartInfo');
      if (info) info.textContent = '尚无施工或研究记录';
      return;
    }
    entries.sort((a, b) => a.start - b.start || a.end - b.end);
    const cols = [];
    entries.forEach(e => {
      let col = cols.findIndex(c => c.end <= e.start + 1);
      if (col < 0) { col = cols.length; cols.push({ end: 0 }); }
      e.col = col;
      cols[col].end = Math.max(cols[col].end, e.end);
    });
    const scale = (H - TOP - BOT) / end;
    const areaW = W - L - R;
    const spacing = Math.min(52, areaW / Math.max(1, cols.length));
    const y = t => TOP + Math.max(0, Math.min(end, t)) * scale;
    const ticks = [];
    for (let t = 0; t <= end; t += 60) {
      ticks.push(`<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" stroke="rgba(216,181,106,.08)"/>` +
        `<text x="4" y="${y(t) + 3}" class="bc-label">${t ? (t / 60) + 'm' : '0'}</text>`);
    }
    const bars = entries.map(e => {
      const bh = Math.max(2, y(e.end) - y(e.start));
      const isTech = e.kind === 'tech';
      const bw = isTech ? 15 : Math.max(10, Math.min(30, 12 + e.workers * 4, spacing - 4));
      const x = L + 8 + e.col * spacing;
      const fill = isTech ? (e.done ? '#6f8fb8' : '#9a86d0') : (e.done ? '#7f9a6f' : '#b8a06a');
      const label = isTech ? `${e.name.slice(0, 6)}${e.done ? ' ✓' : ''}`
        : `${e.name.slice(0, 4)} ${e.site}/${e.qty}`;
      const title = isTech
        ? `科技 ${e.name}${e.building ? ' · ' + e.building : ''} · ${fmtTime(e.start)}–${fmtTime(e.end)} · ${e.done ? '已完成' : '研究中/预估'}`
        : `${e.name} ${e.site}/${e.qty} · ${fmtTime(e.start)}–${e.done ? fmtTime(e.end) : '进行中'} · ${e.workers} 工`;
      return `<g class="bc-bar${isTech ? ' bc-tech' : ''}" data-bc-kind="${isTech ? 'tech' : 'build'}" data-bc-id="${e.id}" data-bc-site="${e.site}" data-bc-start="${e.start}" data-bc-end="${e.end}" data-bc-workers="${e.workers}" data-bc-name="${e.name}" data-bc-building="${e.building || ''}" data-bc-done="${e.done ? '1' : '0'}">
        <rect x="${x}" y="${y(e.start)}" width="${bw}" height="${bh}" rx="2" fill="${fill}" opacity="${e.done ? .72 : .9}"/>
        ${bh > 16 ? `<text x="${x + bw + 4}" y="${y(e.start) + 9}" class="bc-label">${label}</text>` : ''}
        <title>${title}</title>
      </g>`;
    }).join('');
    wrap.innerHTML = `<svg id="planBuildSvg" viewBox="0 0 ${W} ${H}" role="img" aria-label="建筑科技甘特：纵向时间，建筑条宽为工人数，蓝色条为科技研究"
      data-end="${end}" data-w="${W}" data-h="${H}" data-top="${TOP}" data-bot="${BOT}" data-l="${L}">
      <line x1="${L}" x2="${L}" y1="${TOP}" y2="${H - BOT}" stroke="rgba(216,181,106,.25)"/>
      ${ticks.join('')}${bars}
      <g id="planBuildHeadTag" class="bc-playhead">
        <line id="planBuildHeadLine" x1="${L}" x2="${W - R}" y1="${TOP}" y2="${TOP}" stroke="#f1d48a" stroke-width="1.2" stroke-dasharray="4 3"/>
        <rect id="planBuildHeadBox" x="2" y="${TOP - 11}" width="38" height="16" rx="2" fill="#101611" stroke="rgba(216,181,106,.45)"/>
        <text id="planBuildHeadText" x="21" y="${TOP + 1}" text-anchor="middle" class="bc-label bc-playhead-label">0:00</text>
      </g>
    </svg>`;
    bindBuildChartPlayhead();
    wrap.querySelectorAll('.bc-bar').forEach(bar => {
      bar.addEventListener('click', () => {
        const info = $('#planBuildChartInfo');
        if (!info) return;
        const workers = bar.dataset.bcWorkers;
        const start = Number(bar.dataset.bcStart);
        const end = Number(bar.dataset.bcEnd);
        const dur = Math.max(1, end - start);
        const isTech = bar.dataset.bcKind === 'tech';
        info.textContent = isTech
          ? `科技 ${bar.dataset.bcName}${bar.dataset.bcBuilding ? ' · ' + bar.dataset.bcBuilding : ''} · ${fmtTime(start)}–${fmtTime(end)} · ${bar.dataset.bcDone === '1' ? '已完成' : '研究中/预估'}`
          : `${bar.dataset.bcName} · 第 ${bar.dataset.bcSite} 座 · ${fmtTime(start)}–${fmtTime(end)} · ${workers} 工 · ${Math.round(dur)} 秒${bar.dataset.bcDone === '1' ? '（已完成）' : '（进行中/预估）'}`;
      });
    });
    updateBuildPlayheadUI();
  }

  function updateBuildPlayheadUI() {
    const svg = $('#planBuildSvg');
    if (!svg) return;
    const end = Number(svg.dataset.end) || Math.max(60, ui.boardEnd || 0);
    const H = Number(svg.dataset.h) || 200;
    const TOP = Number(svg.dataset.top) || 12;
    const BOT = Number(svg.dataset.bot) || 22;
    const y = TOP + Math.max(0, Math.min(end, playhead)) / end * (H - TOP - BOT);
    const line = $('#planBuildHeadLine');
    const box = $('#planBuildHeadBox');
    const text = $('#planBuildHeadText');
    if (line) {
      line.setAttribute('y1', y);
      line.setAttribute('y2', y);
    }
    if (box) {
      const above = y > TOP + 16;
      const boxY = above ? y - 11 : y + 3;
      box.setAttribute('y', boxY);
    }
    if (text) {
      const above = y > TOP + 16;
      text.setAttribute('y', above ? y - 2 : y + 12);
      text.textContent = fmtTime(playhead);
    }
  }

  function bindBuildChartPlayhead() {
    const svg = $('#planBuildSvg');
    if (!svg) return;
    const end = Number(svg.dataset.end) || Math.max(60, ui.boardEnd || 0);
    const H = Number(svg.dataset.h) || 200;
    const TOP = Number(svg.dataset.top) || 12;
    const BOT = Number(svg.dataset.bot) || 22;
    let scrub = false;
    const move = evt => {
      const r = svg.getBoundingClientRect();
      if (!r.height) return;
      const viewY = (evt.clientY - r.top) / r.height * H;
      const t = (viewY - TOP) / (H - TOP - BOT) * end;
      setPlayhead(t);
    };
    svg.addEventListener('pointerdown', evt => {
      if (evt.target.closest('.bc-bar')) return;
      scrub = true;
      try { svg.setPointerCapture(evt.pointerId); } catch (err) {}
      move(evt);
      evt.preventDefault();
    });
    svg.addEventListener('pointermove', evt => { move(evt); });
    const stop = evt => {
      scrub = false;
      try { svg.releasePointerCapture(evt.pointerId); } catch (err) {}
    };
    svg.addEventListener('pointerup', stop);
    svg.addEventListener('pointercancel', stop);
  }

  const MG_FAMILY_COLORS = {
    militia: '#c98a5c', spear: '#c9b05c', archer: '#6fa57a', skirm: '#8fbf7a',
    cavarcher: '#6f9fbf', handcannon: '#b07a6f', scout: '#a78b6f',
    knight: '#9a86d0', mangonel: '#b58b5c', scorpion: '#8fa05c',
    ram: '#a08060', bombard: '#c06f5f', monk: '#8fa7c0', trebuchet: '#bfa05c'
  };

  function mgFamilyColor(unit) {
    const fam = (T.MILITARY_FAMILIES || []).find(f => f.stages.some(st => st.unit === unit));
    return (fam && MG_FAMILY_COLORS[fam.id]) || '#c78b6b';
  }

  function renderMilitaryGantt() {
    const wrap = $('#planMilGantt');
    if (!wrap || !result) return;
    const info = $('#planMilGanttInfo');
    const count = $('#planMilGanttCount');
    const groups = T.MILITARY_GROUPS || [];
    const groupIndex = new Map(groups.map((g, i) => [g.building, i]));
    const groupNames = new Map(groups.map(g => [g.building, g.name]));
    const rows = [];
    const rowByKey = new Map();
    const addRow = data => {
      if (!data.key || rowByKey.has(data.key)) return rowByKey.get(data.key) || null;
      const order = groupIndex.has(data.type) ? groupIndex.get(data.type) : 99;
      const row = {
        key: data.key, type: data.type,
        name: data.name || groupNames.get(data.type) || data.type,
        index: Number.isFinite(data.index) ? data.index : 0,
        groupOrder: order, done: !!data.done,
        tasks: []
      };
      rowByKey.set(data.key, row);
      rows.push(row);
      return row;
    };
    const eventRow = ev => {
      if (!ev.siteKey) return null;
      if (rowByKey.has(ev.siteKey)) return rowByKey.get(ev.siteKey);
      if (!groupIndex.has(ev.building)) return null;
      const idx = Number(String(ev.siteKey).split('#')[1]) || 0;
      return addRow({
        key: ev.siteKey, type: ev.building,
        name: ev.buildingName || groupNames.get(ev.building) || ev.building,
        index: idx, done: true
      });
    };

    Object.entries(result.builds || {}).forEach(([id, b]) => {
      if (!b || !b.def) return;
      const type = T.buildTypeOf ? T.buildTypeOf(b.def) : String(b.def.id || '').replace(/\d+$/, '');
      if (!groupIndex.has(type)) return;
      (b.sites || []).forEach((site, index) => {
        if (site.startedAt == null && !site.started && !site.done) return;
        addRow({
          key: `${b.def.id}#${index}`, type,
          name: b.name || b.def.name || id, index,
          done: !!site.done
        });
      });
    });

    const events = result.events || [];
    const unitStarts = events.filter(e => e.kind === 'unit_start');
    const unitCompletes = events.filter(e => e.kind === 'unit_complete');
    const techStarts = events.filter(e => e.kind === 'tech_start');
    const techCompletes = events.filter(e => e.kind === 'tech_complete');

    unitStarts.forEach(ev => {
      const row = eventRow(ev);
      if (!row) return;
      const start = Math.max(0, Math.round(Number(ev.start ?? ev.t) || 0));
      const finish = Math.max(start + 1, Math.round(Number(ev.end) || start + 1));
      const done = unitCompletes.some(c => c.planId === ev.planId && c.unit === ev.unit
        && Math.round(Number(c.t) || 0) >= finish);
      const plan = (ui.input.militaryPlan || []).find(p => p.id === ev.planId) || {};
      row.tasks.push({
        kind: 'unit', start, end: finish, done,
        name: ev.name || (T.MILITARY_UNITS[ev.unit] || {}).name || ev.unit,
        unit: ev.unit, planId: ev.planId, target: Number(plan.target) || 0,
        fill: mgFamilyColor(ev.unit)
      });
    });

    techStarts.forEach(ev => {
      const row = eventRow(ev);
      if (!row) return;
      const start = Math.max(0, Math.round(Number(ev.start ?? ev.t) || 0));
      const finish = Math.max(start + 1, Math.round(Number(ev.end) || start + 1));
      const done = techCompletes.some(c => c.tech === ev.tech && c.siteKey === ev.siteKey
        && Math.round(Number(c.t) || 0) >= finish);
      row.tasks.push({
        kind: 'tech', start, end: finish, done,
        name: ev.name || ev.tech, tech: ev.tech,
        fill: done ? '#6f8fb8' : '#8fa7c0'
      });
    });

    if (!rows.length) {
      wrap.innerHTML = '<div class="plan-mil-empty">还没有已开工的军事建筑。先在“建筑计划”添加兵营/靶场/马厩/攻城武器厂/修道院/城堡，这里会按建筑 site 显示训练与研究队列。</div>';
      if (count) count.textContent = '';
      if (info) info.textContent = '暂无军事建筑';
      return;
    }

    rows.sort((a, b) => a.groupOrder - b.groupOrder || a.key.localeCompare(b.key) || a.index - b.index);
    const ordinalByType = new Map();
    rows.forEach(row => {
      const ordinal = (ordinalByType.get(row.type) || 0) + 1;
      ordinalByType.set(row.type, ordinal);
      row.ordinal = ordinal;
      row.tasks.sort((a, b) => a.start - b.start || a.end - b.end);
    });
    const allTasks = rows.reduce((out, row) => out.concat(row.tasks), []);
    const orders = (ui.input.militaryPlan || []).filter(p => p.mode === 'order');
    const targets = Array.from(new Set((ui.input.militaryPlan || [])
      .filter(p => p.mode !== 'order')
      .map(p => Number(p.target) || 0).filter(t => t > 0))).sort((a, b) => a - b);
    const lastTask = allTasks.reduce((m, t) => Math.max(m, t.end), 0);
    const lastTarget = targets.reduce((m, t) => Math.max(m, t), 0);
    const lastOrder = orders.reduce((m, p) => Math.max(m, p.end == null ? (result.horizon || 0) : Number(p.end) || 0), 0);
    const end = Math.min(7200, Math.max(60, Math.ceil((Math.max(lastTask, lastTarget, lastOrder) + 15) / 30) * 30));
    const W = Math.max(560, Math.round(wrap.clientWidth || 860));
    const L = 108, R = 12, TOP = 28, BOT = 26, rowH = 24;
    const areaW = W - L - R;
    const H = TOP + rows.length * rowH + BOT;
    const x = t => L + clamp(Number(t) || 0, 0, end) / end * areaW;
    const tickStep = end <= 300 ? 30 : end <= 900 ? 60 : end <= 1800 ? 120 : 300;
    const ticks = [];
    for (let t = 0; t <= end; t += tickStep) {
      const tx = x(t);
      ticks.push(`<line x1="${tx}" x2="${tx}" y1="18" y2="${H - BOT}" stroke="rgba(216,181,106,.07)"/>`
        + `<text x="${tx}" y="12" text-anchor="middle" class="mg-label">${fmtTime(t)}</text>`);
    }
    const targetLines = targets.map(t => {
      const tx = x(t);
      const anchor = tx < L + 44 ? 'start' : tx > W - R - 44 ? 'end' : 'middle';
      return `<g class="mg-target" data-mg-target="${t}">`
        + `<line x1="${tx}" x2="${tx}" y1="18" y2="${H - BOT}" class="mg-target-line"/>`
        + `<text x="${tx}" y="${H - 11}" text-anchor="${anchor}" class="mg-label mg-target-label">目标 ${fmtTime(t)}</text>`
        + `<title>军事目标 ${fmtTime(t)}</title></g>`;
    }).join('');
    const orderWindows = orders.map(plan => {
      const def = T.MILITARY_UNITS[plan.unit];
      if (!def) return '';
      const type = def.building || 'barracks';
      const from = Math.max(0, Math.round(Number(plan.start) || 0));
      const to = plan.end == null ? end : Math.max(from + 1, Math.min(end, Math.round(Number(plan.end) || end)));
      const x1 = x(from);
      const x2 = Math.max(x1 + 1, x(to));
      return rows.filter(row => row.type === type).map(row => {
        const index = rows.indexOf(row);
        const top = TOP + index * rowH;
        return `<rect class="mg-order-window" data-mg-order="${escAttr(plan.id)}" x="${x1}" y="${top + 3}"`
          + ` width="${x2 - x1}" height="${rowH - 6}" rx="2"><title>订单窗口 ${fmtTime(from)}–${plan.end == null ? '模拟终点' : fmtTime(to)}</title></rect>`;
      }).join('');
    }).join('');

    const rowSvg = rows.map((row, index) => {
      const top = TOP + index * rowH;
      const rowY = top + rowH / 2;
      const status = !row.done ? ' · 建造中' : (!row.tasks.length ? ' · 空闲' : '');
      const bars = row.tasks.map(task => {
        const x1 = x(task.start);
        const x2 = x(task.end);
        const bw = Math.max(1.5, x2 - x1 - 0.5);
        const isTech = task.kind === 'tech';
        const fill = task.fill;
        const label = task.name.length > 9 ? task.name.slice(0, 9) : task.name;
        const statusText = task.done ? '已完成' : '进行中/预估';
        const targetText = task.target ? ` · 目标 ${fmtTime(task.target)}` : '';
        const title = `${isTech ? '科技' : '单位'} ${task.name} · ${row.name} #${row.ordinal} · `
          + `${fmtTime(task.start)}–${fmtTime(task.end)} · ${statusText}${targetText}`;
        return `<g class="mg-bar" data-mg-kind="${task.kind}" data-mg-name="${escAttr(task.name)}"`
          + ` data-mg-building="${escAttr(row.name)}" data-mg-site="${row.ordinal}" data-mg-key="${escAttr(row.key)}"`
          + ` data-mg-start="${task.start}" data-mg-end="${task.end}" data-mg-done="${task.done ? '1' : '0'}"`
          + ` data-mg-label="${escAttr(task.name)}" data-mg-target="${task.target || ''}">`
          + `<rect x="${x1}" y="${rowY - 7}" width="${bw}" height="14" rx="2" fill="${fill}" opacity="${task.done ? .58 : .9}"/>`
          + (bw > 34 ? `<text x="${x1 + 3}" y="${rowY + 3}" class="mg-label" fill="#10150f">${escAttr(label)}</text>` : '')
          + `<title>${escAttr(title)}</title></g>`;
      }).join('');
      return `<g class="mg-row" data-mg-key="${escAttr(row.key)}">`
        + `<line x1="${L}" x2="${W - R}" y1="${top}" y2="${top}" class="mg-row-line"/>`
        + `<text x="6" y="${rowY + 3}" class="mg-label mg-row-label">${escAttr(`${row.name} #${row.ordinal}${status}`)}</text>`
        + bars + '</g>';
    }).join('');

    wrap.innerHTML = `<svg id="planMilGanttSvg" viewBox="0 0 ${W} ${H}" role="img" aria-label="军事生产甘特：每座军事建筑一条队列，单位与科技共用 site"`
      + ` data-end="${end}" data-w="${W}" data-h="${H}" data-l="${L}" data-r="${R}" data-top="${TOP}" data-bot="${BOT}">`
      + `<line x1="${L}" x2="${L}" y1="18" y2="${H - BOT}" stroke="rgba(216,181,106,.25)"/>`
      + `${ticks.join('')}${orderWindows}${targetLines}${rowSvg}`
      + `<g id="planMilGanttHeadTag">`
      + `<line id="planMilGanttHeadLine" x1="${L}" x2="${L}" y1="15" y2="${H - BOT}" stroke="#f1d48a" stroke-width="1.2" stroke-dasharray="4 3"/>`
      + `<rect id="planMilGanttHeadBox" x="${L - 19}" y="0" width="38" height="15" rx="2" fill="#101611" stroke="rgba(216,181,106,.45)"/>`
      + `<text id="planMilGanttHeadText" x="${L}" y="11" text-anchor="middle" class="mg-label mg-head-label">0:00</text></g>`
      + '</svg>';
    if (count) count.textContent = `${rows.length} 座 · ${allTasks.length} 项任务`;
    if (info) info.textContent = allTasks.length
      ? `共 ${allTasks.length} 项军事任务；点击色条查看单位/科技详情。`
      : '军事建筑已就绪，暂无训练/研究任务。';
    bindMilitaryGanttBars();
    updateMilitaryGanttPlayheadUI();
  }

  function bindMilitaryGanttBars() {
    const wrap = $('#planMilGantt');
    if (!wrap) return;
    wrap.querySelectorAll('.mg-bar').forEach(bar => {
      bar.addEventListener('click', () => {
        const info = $('#planMilGanttInfo');
        if (!info) return;
        const kind = bar.dataset.mgKind === 'tech' ? '科技' : '单位';
        const start = Number(bar.dataset.mgStart) || 0;
        const end = Number(bar.dataset.mgEnd) || 0;
        const done = bar.dataset.mgDone === '1';
        const target = Number(bar.dataset.mgTarget) || 0;
        const site = Number(bar.dataset.mgSite) || 1;
        info.textContent = `${kind} ${bar.dataset.mgName} · ${bar.dataset.mgBuilding} 第 ${site} 座 · `
          + `${fmtTime(start)}–${fmtTime(end)} · ${done ? '已完成' : '研究中/训练中/预估'}`
          + (target ? ` · 目标 ${fmtTime(target)}` : '');
      });
    });
  }

  function updateMilitaryGanttPlayheadUI() {
    const svg = $('#planMilGanttSvg');
    if (!svg) return;
    const end = Number(svg.dataset.end) || 0;
    const W = Number(svg.dataset.w) || 0;
    const H = Number(svg.dataset.h) || 0;
    const L = Number(svg.dataset.l) || 0;
    const R = Number(svg.dataset.r) || 0;
    const BOT = Number(svg.dataset.bot) || 0;
    const tag = $('#planMilGanttHeadTag');
    if (!end || !W || !tag) return;
    if (playhead > end + 0.5) {
      tag.style.display = 'none';
      return;
    }
    tag.style.display = '';
    const areaW = W - L - R;
    const x = L + clamp(playhead, 0, end) / end * areaW;
    const line = $('#planMilGanttHeadLine');
    const box = $('#planMilGanttHeadBox');
    const text = $('#planMilGanttHeadText');
    if (line) { line.setAttribute('x1', x); line.setAttribute('x2', x); line.setAttribute('y2', H - BOT); }
    if (box) box.setAttribute('x', clamp(x - 19, L, W - R - 38));
    if (text) { text.setAttribute('x', clamp(x, L, W - R)); text.textContent = fmtTime(playhead); }
  }

  function updatePlayheadUI() {
    updateBuildPlayheadUI();
    updateMilitaryGanttPlayheadUI();
    const line = $('#planPlayhead');
    if (line) line.style.top = `${playheadTop()}px`;
    const clock = $('#planClock');
    if (clock) clock.textContent = fmtTime(playhead);
    const curveHead = $('#planCurveHead');
    if (curveHead) {
      const end = viewEnd();
      const W = curveWidth(), L = 54, R = 18;
      const x = L + (playhead / end) * (W - L - R);
      curveHead.setAttribute('x1', x);
      curveHead.setAttribute('x2', x);
    }
    $$('.plan-row').forEach(row => row.classList.toggle('active', Math.abs(Number(row.dataset.time) - playhead) < 12));
    updateAgeMarkerVisibility();
    renderSummary();
    const foodComp = $('#planFoodComp');
    if (foodComp) {
      const f = T.frameAt(result, playhead);
      foodComp.textContent = FOOD_ORDER.filter(id => (f.pools[id] || 0) > 0)
        .map(id => `${poolShort(id)} ${f.pools[id]}`).join(' · ');
    }
    scheduleSave();
  }

  function setPlayhead(t) {
    // 播放头要能走完画面实际画出的时间轴（含已规划/候选升时代段），
    // 否则位于 boardEnd 之后的“最早可升”提示永远无法被拖到。
    const wasVisible = ageMarkerVisible();
    playhead = Math.round(clamp(t, 0, Math.max(ui.boardEnd, viewEnd())));
    // 候选 🏰 的可见性在播放头跨过“前方 1 分钟”时翻转；
    // board/curve 的高度依赖 visible，必须重绘一次，不能只切 display。
    if (wasVisible !== ageMarkerVisible()) {
      renderBoard();
      renderCurve();
    }
    updatePlayheadUI();
  }

  /* ---------- 交互 ---------- */

  function poolTipHtml(row, target) {
    const f = row.frame || {};
    const parts = [];
    let total = 0;
    let idle = 0;
    if (target === 'food') {
      FOOD_ORDER.forEach(id => {
        const n = Math.round(f.pools?.[id] || 0);
        const i = Math.round(f.idlePools?.[id] || 0);
        total += n;
        idle += i;
        if (n > 0) parts.push(`<div class="tip-line"><span>${poolName(id)}</span><b>${n} 人${i ? ` · 闲 ${i}` : ' · 采集'}</b></div>`);
      });
    } else if (target === 'build') {
      Object.values(f.builds || {}).forEach(b => {
        const n = Math.round(b.builders || 0);
        if (n > 0) {
          total += n;
          parts.push(`<div class="tip-line"><span>${b.name}</span><b>${n} 工 · 建造中</b></div>`);
        }
      });
    } else {
      const n = Math.round(f.pools?.[target] || 0);
      total = n;
      if (n > 0) parts.push(`<div class="tip-line"><span>${poolName(target)}</span><b>${n} 人 · 采集</b></div>`);
    }
    return `<div class="tip-title">${fmtTime(row.time)} · ${target === 'food' ? '食物池' : target === 'build' ? '建造池' : poolName(target)}</div>
      <div class="tip-line"><span>当前共</span><b>${total} 人</b></div>
      ${parts.join('') || '<div class="tip-line"><span>当前无人</span><b>—</b></div>'}
      ${target === 'food' && idle ? `<div class="tip-line"><span>其中闲置</span><b>${idle} 人</b></div>` : ''}`;
  }

  function movePoolTip(evt) {
    const tip = $('#planPoolTip');
    if (!tip || tip.hidden) return;
    const pad = 12;
    const w = tip.offsetWidth || 160;
    const h = tip.offsetHeight || 90;
    let left = evt.clientX + 14;
    let top = evt.clientY + 14;
    if (left + w + pad > window.innerWidth) left = evt.clientX - w - 14;
    if (top + h + pad > window.innerHeight) top = evt.clientY - h - 14;
    tip.style.left = `${Math.max(pad, left)}px`;
    tip.style.top = `${Math.max(pad, top)}px`;
  }

  function showPoolTip(cell, evt) {
    const tip = $('#planPoolTip');
    if (!tip) return;
    const rowEl = cell.closest('.plan-row');
    if (!rowEl) return;
    const row = rows.find(r => r.time === Number(rowEl.dataset.time));
    if (!row) return;
    tip.innerHTML = poolTipHtml(row, cell.dataset.target);
    tip.hidden = false;
    movePoolTip(evt);
  }

  function hidePoolTip() {
    const tip = $('#planPoolTip');
    if (tip) tip.hidden = true;
  }

  function bindBoard() {
    const board = $('#planBoard');
    if (!board) return;
    const timeAtY = clientY => {
      const rect = board.getBoundingClientRect();
      return Math.round(clamp((clientY - rect.top) / PX_PER_SEC, 0, Math.max(ui.boardEnd, viewEnd())));
    };
    board.onclick = evt => {
      if (evt.target.closest('.plan-icon') || evt.target.closest('.plan-plus') ||
          evt.target.closest('.plan-playhead') || evt.target.closest('.plan-sq') ||
          evt.target.closest('.plan-alert-dot') || evt.target.closest('.plan-move-anchor') ||
          evt.target.closest('.plan-hover') || evt.target.closest('.plan-age-marker') ||
          evt.target.closest('.plan-age-time') || evt.target.closest('.plan-tctech-time') ||
          evt.target.closest('.plan-extend-handle')) return;
      setPlayhead(timeAtY(evt.clientY));
    };
    const hover = $('#planHover');
    let hoverAt = 0;
    const hideHover = () => { if (hover) hover.classList.remove('on'); };
    board.addEventListener('pointermove', evt => {
      if (!hover || evt.target.closest('.plan-extend-handle')) { hideHover(); return; }
      const t = timeAtY(evt.clientY);
      hoverAt = t;
      const label = $('#planHoverTime');
      if (label) label.textContent = fmtTime(t);
      hover.style.top = `${t * PX_PER_SEC}px`;
      hover.classList.add('on');
    });
    board.addEventListener('pointerleave', () => { hideHover(); hidePoolTip(); });
    $$('.plan-alert-dot', board).forEach(dot => {
      dot.addEventListener('click', evt => {
        evt.stopPropagation();
        if (!dot._alert) return;
        setPlayhead(dot._alert.time);
        showAlertTip(dot, evt);
      });
      dot.addEventListener('dblclick', evt => {
        evt.stopPropagation();
        if (!dot._alert) return;
        setPlayhead(dot._alert.time);
        hideAlertTip();
        openAllocModal(dot._alert.time);
      });
    });
    const hoverAdd = $('#planHoverAdd');
    if (hoverAdd) hoverAdd.onclick = evt => {
      evt.stopPropagation();
      openAllocModal(hoverAt);
      hideHover();
    };
    $$('.plan-sq.editable', board).forEach(sq => {
      sq.addEventListener('click', evt => {
        evt.stopPropagation();
        openArchiveMenu(sq, sq.dataset.initial ? null : Number(sq.dataset.birthOrdinal));
      });
    });
    $$('.plan-icon', board).forEach(icon => {
      icon.addEventListener('click', evt => {
        evt.stopPropagation();
        if (icon.dataset.buildIdle === '1') {
          const row = rows.find(r => r.time === Number(icon.dataset.time));
          const max = Math.max(1, Math.round(Number((row && row.frame && row.frame.pools && row.frame.pools.build) || 1)));
          openIdleBuildMenu(icon, Number(icon.dataset.time), max);
          return;
        }
        if (icon.dataset.time !== String(selectedTime())) {
          selected.clear();
        }
        const key = `${icon.dataset.time}|${icon.dataset.pool}|${icon.dataset.idx}`;
        if (evt.shiftKey) {
          if (selected.has(key)) selected.delete(key); else selected.add(key);
        } else {
          if (selected.size === 1 && selected.has(key)) selected.clear(); else {
            selected.clear();
            selected.add(key);
          }
        }
        applySelection();
      });
      icon.addEventListener('dblclick', evt => {
        evt.stopPropagation();
        if (icon.dataset.pool && FOOD_RES.includes(icon.dataset.pool)) {
          openFoodMenu(icon, Number(icon.dataset.time), icon.dataset.pool);
        }
      });
      icon.addEventListener('dragstart', evt => {
        evt.stopPropagation();
        if (icon.dataset.locked === '1' || icon.getAttribute('draggable') === 'false') {
          evt.preventDefault();
          return;
        }
        const time = Number(icon.dataset.time);
        if (selectedTime() !== time) selected.clear();
        const key = `${icon.dataset.time}|${icon.dataset.pool}|${icon.dataset.idx}`;
        if (!selected.has(key)) {
          selected.clear();
          selected.add(key);
        }
        applySelection();
        const sources = {};
        $$('.plan-icon.selected', board).forEach(el => {
          const p = el.dataset.pool;
          sources[p] = (sources[p] || 0) + 1;
        });
        dragData = { time, sources };
        if (icon.dataset.currentStart === '1' && icon.dataset.buildId) {
          dragData.cancelPlan = {
            id: icon.dataset.buildId,
            from: icon.dataset.buildFrom || 'build'
          };
        }
        evt.dataTransfer.effectAllowed = 'move';
        evt.dataTransfer.setData('text/plain', JSON.stringify(dragData));
        icon.classList.add('dragging');
      });
      icon.addEventListener('dragend', () => {
        icon.classList.remove('dragging');
        $$('.plan-pool.dragover').forEach(el => el.classList.remove('dragover'));
      });
    });
    $$('.plan-pool', board).forEach(pool => {
      pool.addEventListener('pointerenter', evt => showPoolTip(pool, evt));
      pool.addEventListener('pointermove', movePoolTip);
      pool.addEventListener('pointerleave', hidePoolTip);
      pool.addEventListener('dragover', evt => {
        evt.preventDefault();
        evt.dataTransfer.dropEffect = 'move';
        pool.classList.add('dragover');
      });
      pool.addEventListener('dragleave', () => pool.classList.remove('dragover'));
      pool.addEventListener('drop', evt => {
        evt.preventDefault();
        pool.classList.remove('dragover');
        let payload = null;
        try { payload = JSON.parse(evt.dataTransfer.getData('text/plain')); } catch (err) { payload = dragData; }
        if (!payload || !payload.sources) return;
        const targetRes = pool.dataset.target;
        const target = targetRes === 'food' ? activeFoodPool() : targetRes;
        let total = 0;
        let retainedPlan = false;
        if (payload.cancelPlan) {
          const plan = (ui.input.builds || []).find(x => x.id === payload.cancelPlan.id);
          const buildPool = `build:${payload.cancelPlan.id}`;
          const count = payload.sources[buildPool] || 1;
          if (plan) {
            // 只撤回当前施工村民，不删除计划；计划卡里仍可调人数/删除。
            plan.count = Math.max(0, Math.round((plan.count || 0) - count));
            plan.paused = plan.count <= 0;
            if (plan.auto && plan.paused) {
              const hit = Object.entries(AUTO_BUILD_MAP).find(([, spec]) => spec.id === plan.id);
              if (hit) ui.autoCancel[hit[0]] = true;
            }
            addMove(payload.time, buildPool, target, count);
            total += count;
            retainedPlan = true;
          }
        }
        Object.keys(payload.sources).forEach(from => {
          if (from === target || from.startsWith('build:')) return;
          const count = payload.sources[from];
          if (count > 0) { addMove(payload.time, from, target, count); total += count; }
        });
        selected.clear();
        if (total) {
          simulate();
          renderAll();
          if (retainedPlan) {
            toast(`已撤回 ${total} 人，建筑计划保留；可在计划卡重新设置人数`);
          } else {
            toast(`已调配 ${total} 人到 ${poolName(target)}`);
          }
        } else {
          toast('源池与目标池相同，没有产生调配');
        }
      });
    });
    const plus = $$('.plan-plus', board);
    plus.forEach(btn => btn.addEventListener('click', evt => {
      evt.stopPropagation();
      openPlusMenu(Number(btn.dataset.addTime), btn);
    }));
    $$('.plan-age-time[data-age-edit]', board).forEach(btn => {
      btn.addEventListener('click', evt => {
        evt.stopPropagation();
        openAgeMenu(Number(btn.dataset.ageEdit), btn);
      });
    });
    $$('.plan-age-marker', board).forEach(btn => {
      btn.addEventListener('click', evt => {
        evt.stopPropagation();
        openPlusMenu(Number(btn.dataset.ageEarliest), btn);
      });
    });
    $$('.plan-tctech-time[data-tctech-edit]', board).forEach(btn => {
      btn.addEventListener('click', evt => {
        evt.stopPropagation();
        openTcTechMenu(Number(btn.dataset.tctechEdit), btn.dataset.tctechId, btn);
      });
    });
    $$('.plan-node-del', board).forEach(btn => {
      btn.addEventListener('click', evt => {
        evt.stopPropagation();
        deleteMovesAt(Number(btn.dataset.delMoveTime));
      });
    });
    $$('.plan-node-resume', board).forEach(btn => {
      btn.addEventListener('click', evt => {
        evt.stopPropagation();
        resumeTrainingAt(Number(btn.dataset.resumeTime));
      });
    });
    const handle = $('#planExtendHandle');
    if (handle) {
      let startY = null;
      let startEnd = 0;
      let moved = false;
      handle.addEventListener('pointerdown', evt => {
        startY = evt.clientY;
        startEnd = ui.boardEnd;
        moved = false;
        handle.setPointerCapture(evt.pointerId);
        evt.preventDefault();
      });
      handle.addEventListener('pointermove', evt => {
        if (startY == null) return;
        const dy = evt.clientY - startY;
        if (Math.abs(dy) < 1) return;
        moved = true;
        ui.boardEnd = Math.round(clamp(startEnd + dy / PX_PER_SEC, 25, 3600));
        playhead = Math.min(playhead, ui.boardEnd);
        const nextTop = ui.boardEnd * PX_PER_SEC + 6;
        board.style.height = `${nextTop + 30}px`;
        handle.style.top = `${nextTop}px`;
      });
      handle.addEventListener('pointerup', () => {
        if (startY == null) return;
        startY = null;
        if (!moved) extendPlan(25);
        else {
          syncManualBirths(ui.boardEnd);
          simulate();
          renderAll();
        }
      });
      handle.addEventListener('pointercancel', () => { startY = null; });
    }
  }

  function selectedTime() {
    if (!selected.size) return null;
    return Number(Array.from(selected)[0].split('|')[0]);
  }

  function applySelection() {
    $$('.plan-icon').forEach(icon => {
      icon.classList.toggle('selected', selected.has(`${icon.dataset.time}|${icon.dataset.pool}|${icon.dataset.idx}`));
    });
    renderSelectionBar();
  }

  function selectionSources() {
    const counts = {};
    let time = null;
    selected.forEach(key => {
      const [t, pool] = key.split('|');
      time = Number(t);
      counts[pool] = (counts[pool] || 0) + 1;
    });
    return { time, counts };
  }

  function renderSelectionBar() {
    const bar = $('#planSelectionBar');
    if (!bar) return;
    if (!selected.size) { bar.hidden = true; bar.innerHTML = ''; return; }
    const { time, counts } = selectionSources();
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const parts = Object.entries(counts).map(([pool, n]) => `${poolShort(pool)} ${n}`).join(' · ');
    const builds = (ui.input.builds || []).filter(b => b.visible !== false && !b.auto);
    bar.hidden = false;
    bar.innerHTML = `<span>已选 <b>${total}</b> 人 @ ${fmtTime(time)}（${parts}）</span>
      <select id="planSelectionBuild" aria-label="选择要建造的建筑">
        ${builds.map(b => `<option value="${b.id}">${b.name} · ${buildSecondsOf(b)}s</option>`).join('')}
      </select>
      <button type="button" id="planSelectionBuildBtn">派去建造</button>
      <button type="button" id="planSelectionClear">取消选择</button>`;
    const btn = $('#planSelectionBuildBtn');
    if (btn) btn.onclick = () => {
      const id = $('#planSelectionBuild')?.value;
      const b = (ui.input.builds || []).find(x => x.id === id);
      if (!b) return;
      b.enabled = true;
      b.trigger = 'time';
      b.start = Math.max(0, Math.round(time));
      b.count = 0;
      b.from = Object.keys(counts)[0] || b.from;
      Object.entries(counts).forEach(([from, count]) => addMove(time, from, T.buildPoolOf(id), count));
      selected.clear();
      simulate();
      renderAll();
      toast(`已在 ${fmtTime(time)} 派 ${total} 人去建造${b.name}`);
    };
    const clear = $('#planSelectionClear');
    if (clear) clear.onclick = () => { selected.clear(); applySelection(); };
  }

  function addMove(t, from, to, count) {
    if (from === to || !count) return;
    t = Math.round(t);
    const moves = ui.input.moves || [];
    let remaining = count;
    // 同一时刻的连续拖动应折叠成一条净调配：
    // 肉→木 1、木→金 1 改写为 肉→金 1；再 金→肉 1 则完全消失。
    for (let guard = 0; guard < 100 && remaining > 0; guard++) {
      let idx = -1;
      for (let i = moves.length - 1; i >= 0; i--) {
        const m = moves[i];
        if (m.t === t && m.to === from && m.count > 0) { idx = i; break; }
      }
      if (idx < 0) break;
      const prior = moves[idx];
      const take = Math.min(remaining, prior.count);
      if (take >= prior.count - 1e-9) moves.splice(idx, 1);
      else prior.count -= take;
      remaining -= take;
      if (prior.from !== to) addMove(t, prior.from, to, take);
    }
    if (remaining > 0) {
      const existing = moves.find(m => m.t === t && m.from === from && m.to === to);
      if (existing) existing.count += remaining;
      else moves.push({
        id: `m${Date.now()}${Math.floor(Math.random() * 999)}`,
        t, from, to, count: remaining
      });
    }
    ui.input.moves = moves;
  }

  function bindPlusSubmenus(menu) {
    menu.querySelectorAll('.plan-plus-sub > button[data-sub]').forEach(btn => {
      btn.onclick = evt => {
        evt.preventDefault();
        evt.stopPropagation();
        const sub = btn.parentElement;
        const wasOpen = sub.classList.contains('open');
        menu.querySelectorAll('.plan-plus-sub.open').forEach(x => x.classList.remove('open'));
        if (wasOpen) return;
        sub.classList.add('open');
        const panel = sub.querySelector('.plan-plus-submenu');
        if (!panel) return;
        sub.classList.remove('flip', 'up');
        const r = panel.getBoundingClientRect();
        if (r.right > window.innerWidth - 8) sub.classList.add('flip');
        if (r.bottom > window.innerHeight - 8) sub.classList.add('up');
      };
    });
  }

  function openPlusMenu(time, anchor) {
    closePlusMenu();
    const menu = document.createElement('div');
    menu.className = 'plan-plus-menu';
    menu.id = 'planPlusMenu';
    menu.style.minWidth = '196px';
    const available = T.availablePools(ui.input);
    const foodPools = FOOD_ORDER.filter(id => available.includes(id));
    if (!foodPools.length) foodPools.push('farm');
    const atFrame = T.frameAt(result, time);
    const ageName = name => (T.AGE_NAMES || {})[name] || name || '';

    const tcTechRows = (T.TC_TECH_ORDER || []).map(id => {
      const def = T.TC_TECHS[id];
      if (!def) return '';
      const done = !!(atFrame.tcTechs && atFrame.tcTechs[id]);
      const plan = (ui.input.tcTechPlan || []).find(item => item.id === id);
      const active = atFrame.tcTechTask && atFrame.tcTechTask.id === id;
      const st = atFrame.tcTechStates && atFrame.tcTechStates[id];
      const ready = tcTechReadyAt(atFrame, id);
      const cost = techCostLabel(def.cost);
      const rejected = st && st.status === 'rejected';
      const label = done ? '已完成' : active ? '研究中'
        : rejected ? '已拒绝 · 点击取消'
        : plan ? `已排 ${fmtTime(plan.at)}` : ready.label;
      const disabled = done || active || (!!plan && !rejected) || (!rejected && !ready.ok);
      return `<button type="button" class="plan-tech-pick plan-tctech-pick" data-choice="${rejected ? 'tcTechCancel' : 'tcTech'}" data-tech="${id}" ${disabled ? 'disabled' : ''}>
        <span class="plan-tech-lv">🏛</span>
        <span class="plan-tech-pick-name">${def.name}</span>
        <span class="plan-tech-pick-meta">${cost} · ${def.time}s · ${ageName(def.age)}</span>
        <span class="plan-tech-pick-state">${label}</span>
      </button>`;
    }).join('');

    let ageGroup = '';
    const nextAge = T.NEXT_AGE && T.NEXT_AGE[atFrame.age];
    const nextDef = nextAge && T.AGE_DEFS && T.AGE_DEFS[nextAge];
    if (nextAge && nextDef) {
      const target = ui.input.ages && ui.input.ages[nextAge];
      const active = atFrame.ageTask && atFrame.ageTask.age === nextAge;
      let label = '';
      let disabled = true;
      let choice = '';
      if (active) {
        label = `升${AGE_LABELS[nextAge]}进行中 · 剩 ${Math.max(0, Math.ceil(active.end - time))}s`;
      } else if (ui.input.ageMode === 'actual' && target != null) {
        label = `已排升${AGE_LABELS[nextAge]} · 目标 ${fmtTime(target)}`;
      } else {
        const missing = [];
        if (!canAffordFrame(atFrame, nextDef.cost)) {
          missing.push(`资源不足（${ageCostText(nextAge)}）`);
        }
        if (!atFrame.agePrereqMet) {
          const p = atFrame.agePrereq;
          missing.push(p ? `${p.label} ${p.count}/${p.need}` : '前置建筑');
        }
        if (atFrame.training) missing.push('TC 训练中');
        if (atFrame.tcTechTask) missing.push('TC 研究中');
        if (missing.length) {
          label = `需 ${missing.join('；')}`;
        } else {
          label = `${ageCostText(nextAge)} · ${nextDef.time}s · 目标 ${fmtTime(time + nextDef.time)}`;
          disabled = false;
          choice = 'age';
        }
      }
      ageGroup = `<div class="plan-plus-group"><div class="plan-plus-group-head">升时代</div>
        <button type="button" data-choice="${choice}" data-age="${nextAge}" ${disabled ? 'disabled' : ''}>🏰 升${AGE_LABELS[nextAge]}${label ? ` · ${label}` : ''}</button>
      </div>`;
    }

    menu.innerHTML = `<div class="plan-plus-head">${fmtTime(time)} · TC 下一步</div>
      <div class="plan-plus-group"><div class="plan-plus-group-head">新生村民去向</div>
        <div class="plan-plus-sub">
          <button type="button" data-sub="food">食物 <span class="plan-plus-sub-count">${foodPools.length}</span></button>
          <div class="plan-plus-submenu">
            ${foodPools.map(id => `<button type="button" data-choice="food" data-pool="${id}">食物 · ${poolName(id)}</button>`).join('')}
          </div>
        </div>
        <button type="button" data-choice="wood" data-pool="wood">木材</button>
        <button type="button" data-choice="gold" data-pool="gold">黄金</button>
        <button type="button" data-choice="stone" data-pool="stone">石头</button>
        <button type="button" data-choice="build" data-pool="build">建筑池（待命）</button>
      </div>
      <div class="plan-plus-group"><div class="plan-plus-group-head">TC 科技</div>
        <div class="plan-plus-sub">
          <button type="button" data-sub="tctech">TC 科技 <span class="plan-plus-sub-count">${(T.TC_TECH_ORDER || []).length}</span></button>
          <div class="plan-plus-submenu plan-tctech-submenu">${tcTechRows || '<span class="plan-muted">不可用</span>'}</div>
        </div>
      </div>
      ${ageGroup}
      <div class="plan-plus-group">
        <button type="button" data-choice="stop">断农（从此停训）</button>
      </div>`;
    document.body.appendChild(menu);
    menu.style.overflow = 'visible';
    const r = anchor.getBoundingClientRect();
    const mw = menu.offsetWidth || 250;
    const mh = menu.offsetHeight || 360;
    menu.style.left = `${Math.max(8, Math.min(window.innerWidth - mw - 10, r.left))}px`;
    menu.style.top = `${Math.max(8, Math.min(window.innerHeight - mh - 10, r.bottom + 4))}px`;
    bindPlusSubmenus(menu);
    menu.querySelectorAll('button[data-choice]').forEach(btn => {
      btn.onclick = () => {
        const choice = btn.dataset.choice;
        if (choice === 'stop') stopAt(time);
        else if (choice === 'tcTech') scheduleTcTechAt(time, btn.dataset.tech);
        else if (choice === 'tcTechCancel') cancelTcTech(btn.dataset.tech);
        else if (choice === 'age') scheduleAgeAt(time, btn.dataset.age);
        else addVillagerAt(time, btn.dataset.pool);
        closePlusMenu();
      };
    });
    setTimeout(() => document.addEventListener('pointerdown', outsidePlus, { once: true }), 0);
  }

  function openAgeMenu(time, anchor) {
    closePlusMenu();
    const win = ageWindows().find(w => Math.abs(w.start - time) < 1);
    if (!win) return;
    const age = win.age;
    const started = !!win.event;
    const menu = document.createElement('div');
    menu.className = 'plan-plus-menu';
    menu.id = 'planPlusMenu';
    menu.style.minWidth = '240px';
    menu.innerHTML = `<div class="plan-plus-head">🏰 升${AGE_LABELS[age] || age}时代</div>
      <div class="plan-plus-group"><div class="plan-plus-group-head">${fmtTime(win.start)}–${fmtTime(win.end)} · 占 TC${started ? ' · 进行中' : ' · 等待资源/TC'}</div>
        ${started ? '<div class="plan-muted" style="padding:2px 8px 6px">取消后会删除这次升级及后续时代目标，回到开始升级的时刻重新计算。</div>' : ''}
        <button type="button" data-age-cancel>${started ? '取消升时代（回到开始时刻）' : '取消升时代计划'}</button>
      </div>`;
    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(window.innerWidth - 245, r.left))}px`;
    menu.style.top = `${Math.max(8, Math.min(window.innerHeight - 150, r.bottom + 4))}px`;
    const cancel = menu.querySelector('[data-age-cancel]');
    if (cancel) cancel.onclick = () => {
      const at = win.start;
      clearAgePlan(age);
      setPlayhead(at);
      closePlusMenu();
    };
    setTimeout(() => document.addEventListener('pointerdown', outsidePlus, { once: true }), 0);
  }

  function outsidePlus(evt) {
    const menu = $('#planPlusMenu');
    if (menu && !menu.contains(evt.target)) closePlusMenu();
  }

  function closePlusMenu() {
    const menu = $('#planPlusMenu');
    if (menu) menu.remove();
  }

  function resumeTrainingAt(time) {
    const t = Math.round(clamp(time, 0, ui.boardEnd));
    const f = T.frameAt(result, t);
    if (f.stock.food + 1e-6 < 50) {
      toast(`食物不足（${Math.floor(f.stock.food)}/50），暂时无法恢复出农`);
      return;
    }
    if (f.pop >= f.houseCap) {
      toast(`人口已满（${f.pop}/${f.houseCap}），先补房屋再恢复出农`);
      return;
    }
    ui.stopped = false;
    ui.input.stopTrainingAt = null;
    ui.input.trainingHoldUntil = 0;
    ui.input.stopAtPop = ui.input.startVillagers;
    ui.input.manualBirths = (ui.input.manualBirths || []).filter(m => m.time < t);
    const next = t + 25;
    ui.input.manualBirths.push({ time: next, inherit: true });
    if (next + 25 > ui.boardEnd) ui.boardEnd = next + 25;
    syncManualBirths(ui.boardEnd);
    simulate();
    playhead = t;
    renderAll();
    toast(`已从 ${fmtTime(t)} 恢复出农，下一村民约 ${fmtTime(next)} 出生`);
  }

  function addVillagerAt(time, targetPool) {
    if (ui.stopped) {
      resumeTrainingAt(time);
      return;
    }
    const ordinal = result.births.length + 1;
    const explicit = !!(targetPool && T.availablePools(ui.input).includes(targetPool));
    ui.input.stopAtPop = ui.input.startVillagers;
    ui.input.manualBirths = (ui.input.manualBirths || [])
      .filter(m => m.time !== time)
      .concat(explicit ? { time, target: targetPool, inherit: false } : { time, inherit: true });
    ui.input.stopTrainingAt = null;
    ui.input.trainingHoldUntil = 0;
    ui.stopped = false;
    if (time + 25 > ui.boardEnd) ui.boardEnd = Math.ceil((time + 25) / 25) * 25;
    syncManualBirths(ui.boardEnd);
    simulate();
    playhead = time;
    renderAll();
    const b = result.births.find(x => x.ordinal === ordinal) || result.births.find(x => Math.abs(x.t - time) < 1);
    if (b) toast(`第 ${b.ordinal} 个村民：${fmtTime(b.t)} 出生 → ${poolName(b.pool)}`);
    else toast(`已在 ${fmtTime(time)} 排入村民，资源不足时会顺延`);
  }

  function stopAt(time) {
    const f = T.frameAt(result, time);
    ui.input.stopAtPop = Math.max(ui.input.startVillagers, f.pop);
    ui.input.stopTrainingAt = time;
    ui.input.trainingHoldUntil = 0;
    ui.input.manualBirths = (ui.input.manualBirths || []).filter(m => m.time < time);
    ui.stopped = true;
    if (time + 25 > ui.boardEnd) ui.boardEnd = Math.ceil((time + 25) / 25) * 25;
    simulate();
    playhead = time;
    renderAll();
    toast(`已停农：${fmtTime(time)} 起保留加号，之后可继续加人`);
  }

  function extendPlan(seconds = 25) {
    ui.boardEnd = Math.min(3600, ui.boardEnd + seconds);
    playhead = Math.min(playhead, ui.boardEnd);
    syncManualBirths(ui.boardEnd);
    simulate();
    renderAll();
  }

  let allocDraftTime = null;
  let allocDraftRows = [];
  let allocSelectedFrom = null;

  function allocPoolLabel(id) {
    return id === 'build' ? '建筑池（待命）' : poolName(id);
  }

  function allocRowHtml(row) {
    const opts = poolOptions(row.from);
    const toOpts = poolOptions(row.to);
    return `<div class="plan-alloc-row">
      <select data-alloc-field="from">${opts}</select>
      <span class="plan-alloc-arrow">→</span>
      <select data-alloc-field="to">${toOpts}</select>
      <input data-alloc-field="count" type="number" min="1" max="200" value="${Math.max(1, Number(row.count) || 1)}">
      <button type="button" class="plan-alloc-del" title="删除这一条">×</button>
    </div>`;
  }

  function renderAllocRows() {
    const wrap = $('#planAllocRows');
    if (!wrap) return;
    wrap.innerHTML = allocDraftRows.length
      ? allocDraftRows.map(allocRowHtml).join('')
      : '<div class="plan-alloc-empty-rows">暂无调配；点“添加一条调配”后选择来源、去向和人数。</div>';
    $$('.plan-alloc-del', wrap).forEach((btn, i) => {
      btn.onclick = () => {
        allocDraftRows.splice(i, 1);
        renderAllocRows();
        renderAllocSnapshot(allocDraftTime);
      };
    });
    const updateDraftField = (el) => {
      const rowEl = el.closest('.plan-alloc-row');
      const idx = Array.from(wrap.children).indexOf(rowEl);
      if (idx < 0 || !allocDraftRows[idx]) return;
      const field = el.dataset.allocField;
      allocDraftRows[idx][field] = field === 'count'
        ? Math.max(1, Math.min(200, Math.round(Number(el.value) || 1)))
        : el.value;
    };
    $$('[data-alloc-field]', wrap).forEach(el => {
      el.oninput = () => {
        updateDraftField(el);
        renderAllocSnapshot(allocDraftTime);
      };
      el.onchange = () => {
        updateDraftField(el);
        renderAllocSnapshot(allocDraftTime);
      };
    });
  }

  function allocPreviewPools(f) {
    const pools = { ...(f.pools || {}) };
    allocDraftRows.forEach(r => {
      if (pools[r.from] != null) pools[r.from] = Math.max(0, pools[r.from] - r.count);
      if (pools[r.to] != null) pools[r.to] = (pools[r.to] || 0) + r.count;
    });
    return pools;
  }

  function renderAllocSnapshot(time) {
    const wrap = $('#planAllocSnapshot');
    if (!wrap || !result) return;
    const baseRow = rows.find(r => r.time === time && r.kind !== 'move') || rows.find(r => r.time === time);
    const baseFrame = (baseRow && baseRow.frame) || T.frameAt(result, time);
    const preview = allocPreviewPools(baseFrame);
    const poolIds = ['meat', 'berries', 'farm', 'wood', 'gold', 'stone', 'build'];
    const cols = poolIds.map(id => {
      const n = Math.max(0, Math.round(preview[id] || 0));
      const people = Array.from({ length: Math.min(n, 16) }, (_, i) =>
        `<button type="button" class="alloc-snap-person ${allocSelectedFrom === id ? 'selected' : ''} ${id === 'build' ? 'build-idle' : ''}"
          data-alloc-from="${id}" data-alloc-build-idle="${id === 'build' ? '1' : '0'}"
          title="${id === 'build' ? '建筑池闲置：点击选择建筑' : '选择这个村民，再点目标池'}"
          style="--ac:${poolColor(id)}">${id === 'build' ? '工' : poolName(id).slice(0, 1)}</button>`).join('');
      const extra = n > 16 ? `<span class="alloc-snap-empty">+${n - 16}</span>` : '';
      return `<div class="alloc-snap-col ${allocSelectedFrom === id ? 'selected' : ''}" data-alloc-to="${id}">
        <div class="alloc-snap-label">${allocPoolLabel(id)} <b>${n}</b></div>
        <div class="alloc-snap-icons">${people || '<span class="alloc-snap-empty">—</span>'}${extra}</div>
      </div>`;
    }).join('');
    wrap.innerHTML = `<div class="alloc-snap-title">${fmtTime(time)} · 调配草稿</div>
      <div class="alloc-snap-grid">${cols}</div>
      <div class="alloc-snap-hint">先点一个村民，再点目标池；改动会立即反映到时间轴。也可用下方表单精确编辑。</div>`;
    $$('.alloc-snap-person', wrap).forEach(btn => {
      btn.onclick = evt => {
        evt.stopPropagation();
        if (btn.dataset.allocBuildIdle === '1') {
          openIdleBuildMenu(btn, time, Math.max(1, Math.round(Number(preview.build || 1))));
          return;
        }
        allocSelectedFrom = btn.dataset.allocFrom;
        renderAllocSnapshot(time);
      };
    });
    $$('.alloc-snap-col', wrap).forEach(col => {
      col.onclick = () => {
        if (!allocSelectedFrom || allocSelectedFrom === col.dataset.allocTo) return;
        addAllocDraft(allocSelectedFrom, col.dataset.allocTo);
      };
    });
  }

  function addAllocDraft(from, to, count = 1) {
    if (!from || !to || from === to) return;
    const existing = allocDraftRows.find(r => r.from === from && r.to === to);
    if (existing) existing.count += count;
    else allocDraftRows.push({ from, to, count });
    allocSelectedFrom = null;
    renderAllocRows();
    renderAllocSnapshot(allocDraftTime);
  }

  function openAllocModal(time) {
    const t = Math.round(clamp(time, 0, ui.boardEnd));
    if (!result) return;
    allocDraftTime = t;
    allocSelectedFrom = null;
    const existing = (ui.input.moves || []).filter(m => m.t === t);
    allocDraftRows = existing.map(m => ({ from: m.from, to: m.to, count: m.count }));
    // 新增调配时不要替用户预填“肉→木材”一行；空态由提示引导添加。
    const overlay = $('#planAllocOverlay');
    if (!overlay) return;
    const timeEl = $('#planAllocTime');
    if (timeEl) timeEl.textContent = fmtTime(t);
    renderAllocSnapshot(t);
    renderAllocRows();
    overlay.hidden = false;
    playhead = t;
    updatePlayheadUI();
    const first = $('#planAllocRows select');
    if (first) first.focus();
  }

  function closeAllocModal() {
    const overlay = $('#planAllocOverlay');
    if (overlay) overlay.hidden = true;
    allocDraftRows = [];
    allocDraftTime = null;
    allocSelectedFrom = null;
  }

  function saveAllocModal() {
    if (allocDraftTime == null) return;
    const t = allocDraftTime;
    const rows = [];
    $$('#planAllocRows .plan-alloc-row').forEach(row => {
      const from = row.querySelector('[data-alloc-field="from"]')?.value;
      const to = row.querySelector('[data-alloc-field="to"]')?.value;
      const count = Math.max(1, Math.round(Number(row.querySelector('[data-alloc-field="count"]')?.value) || 1));
      if (from && to && from !== to) rows.push({ from, to, count });
    });
    const before = (ui.input.moves || []).length;
    ui.input.moves = (ui.input.moves || []).filter(m => m.t !== t);
    rows.forEach(r => addMove(t, r.from, r.to, r.count));
    const has = (ui.input.moves || []).some(m => m.t === t);
    ui.moveRows = (ui.moveRows || []).filter(x => x !== t);
    if (has) ui.moveRows.push(t);
    if (t + 25 > ui.boardEnd) ui.boardEnd = t + 25;
    ui.moveRows.sort((a, b) => a - b);
    closeAllocModal();
    simulate();
    renderAll();
    toast(has ? `已在 ${fmtTime(t)} 保存调配事件` : `已清空 ${fmtTime(t)} 的调配事件`);
  }

  function insertMoveRowAt(time) {
    openAllocModal(time);
  }

  function insertMoveRow() {
    openAllocModal(playhead);
  }

  function deleteMovesAt(time) {
    const hadRow = ui.moveRows.includes(time);
    const hadMove = (ui.input.moves || []).some(m => m.t === time);
    if (!hadRow && !hadMove) {
      toast('没有找到该时刻的调配记录');
      return;
    }
    ui.input.moves = (ui.input.moves || []).filter(m => m.t !== time);
    ui.moveRows = ui.moveRows.filter(t => t !== time);
    hideMoveTip(true);
    simulate();
    renderAll();
    toast(`已删除 ${fmtTime(time)} 的调配节点`);
  }

  function deleteMoveById(id) {
    ui.input.moves = (ui.input.moves || []).filter(m => m.id !== id);
    const times = new Set((ui.input.moves || []).map(m => m.t));
    ui.moveRows = ui.moveRows.filter(t => times.has(t));
    hideMoveTip(true);
    simulate();
    renderAll();
    toast('已删除该笔调配');
  }

  function openFoodMenu(anchor, time, fromPool) {
    closePlusMenu();
    const menu = document.createElement('div');
    menu.className = 'plan-plus-menu';
    menu.id = 'planPlusMenu';
    const options = FOOD_ORDER.filter(id => id === 'farm' || ui.input.pools[id]?.enabled);
    menu.innerHTML = `<div class="plan-plus-head">${fmtTime(time)} · 切换到食物来源</div>` +
      options.map(id => `<button type="button" data-food-pool="${id}" ${id === fromPool ? 'disabled' : ''}>${poolName(id)}</button>`).join('');
    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    menu.style.left = `${Math.min(window.innerWidth - 170, r.left)}px`;
    menu.style.top = `${Math.min(window.innerHeight - 180, r.bottom + 4)}px`;
    let applied = false;
    menu.querySelectorAll('button').forEach(btn => {
      btn.onclick = () => {
        if (applied) return;
        applied = true;
        const to = btn.dataset.foodPool;
        closePlusMenu();
        if (!to || to === fromPool) return;
        addMove(time, fromPool, to, 1);
        simulate();
        renderAll();
        toast(`已将 1 人切换到 ${poolName(to)}`);
      };
    });
    setTimeout(() => document.addEventListener('pointerdown', outsidePlus, { once: true }), 0);
  }

  function freezeInheritedAfter(time) {
    const later = (ui.input.manualBirths || []).filter(m => m.time > time && m.inherit);
    later.forEach(m => {
      const b = result.births.find(x => x.t === m.time);
      if (!b) return;
      m.target = b.targetPool;
      m.inherit = false;
    });
  }

  function openArchiveMenu(anchor, ordinal) {
    closePlusMenu();
    const menu = document.createElement('div');
    menu.className = 'plan-plus-menu';
    menu.id = 'planPlusMenu';
    const birth = ordinal == null ? null : result.births.find(b => b.ordinal === ordinal);
    const foodOptions = FOOD_ORDER
      .filter(id => id === 'farm' || ui.input.pools[id]?.enabled)
      .map(id => [id, poolName(id), id]);
    const options = foodOptions.concat([
      ['wood', '木材', 'wood'],
      ['gold', '黄金', 'gold'],
      ['stone', '石头', 'stone'],
      ['build', '建筑池（待命）', 'build']
    ]);
    const title = ordinal == null ? '起始 3 村的去向' : `第 ${ordinal} 个新村民 · 出生去向`;
    menu.innerHTML = `<div class="plan-plus-head">${title}</div>` +
      options.map(([, label, pool]) => `<button type="button" data-pool="${pool}">${label}</button>`).join('') +
      (ordinal == null ? '' : '<button type="button" data-choice="convert">改为不造村民，选择升时代/科技</button>' +
        '<button type="button" data-choice="stop">断农（从此停训）</button>' +
        '<button type="button" data-reset="1">恢复继承</button>');
    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    menu.style.left = `${Math.min(window.innerWidth - 180, r.left)}px`;
    menu.style.top = `${Math.min(window.innerHeight - 300, r.bottom + 4)}px`;
    menu.querySelectorAll('button').forEach(btn => {
      btn.onclick = () => {
        if (btn.dataset.choice === 'convert') {
          closePlusMenu();
          if (birth) {
            const t = birth.t;
            // 把这个村民槽改成“停训 + 在该时刻选择下一步”，
            // 这样最后一个村民可以直接换成升时代或 TC 科技。
            stopAt(t);
            const plus = document.querySelector(`.plan-plus[data-add-time="${t}"]`);
            if (plus) openPlusMenu(t, plus);
          }
          return;
        }
        if (btn.dataset.choice === 'stop') {
          closePlusMenu();
          if (birth) stopAt(birth.t);
          return;
        }
        if (btn.dataset.reset) {
          delete (ui.input.birthTargets || {})[ordinal];
          const m = (ui.input.manualBirths || []).find(x => birth && x.time === birth.t);
          if (m) { m.inherit = true; delete m.target; }
        } else if (ordinal == null) {
          freezeInheritedAfter(0);
          ui.input.startPool = btn.dataset.pool;
        } else {
          // 历史节点只改这一个村民；先把后续“继承”档案锁定为当前去向，
          // 避免改一个历史节点导致后面整条分配链跟着改。
          freezeInheritedAfter(birth ? birth.t : 0);
          ui.input.birthTargets = ui.input.birthTargets || {};
          ui.input.birthTargets[ordinal] = btn.dataset.pool;
          const m = (ui.input.manualBirths || []).find(x => birth && x.time === birth.t);
          if (m) { m.target = btn.dataset.pool; m.inherit = false; }
          else if (birth) {
            ui.input.manualBirths = (ui.input.manualBirths || [])
              .concat({ time: birth.t, target: btn.dataset.pool, inherit: false });
          }
        }
        closePlusMenu();
        simulate();
        renderAll();
        toast(ordinal == null ? '已改起始村民去向' : `第 ${ordinal} 个村民的出生去向已更新`);
      };
    });
    setTimeout(() => document.addEventListener('pointerdown', outsidePlus, { once: true }), 0);
  }

  function bindCurve() {
    const svg = $('#planCurveSvg');
    if (!svg) return;
    const hit = $('#planCurveHit');
    if (!hit) return;
    const hover = $('#planCurveHover');
    const tip = $('#planCurveTip');
    const timeFrom = evt => {
      const rect = svg.getBoundingClientRect();
      const W = curveMeta ? curveMeta.W : curveWidth();
      const vx = (evt.clientX - rect.left) / rect.width * W;
      const end = curveMeta ? curveMeta.end : Math.max(60, ui.boardEnd);
      return Math.round(clamp((vx - 54) / (W - 54 - 18) * end, 0, end));
    };
    const hideHover = () => {
      if (hover) hover.style.opacity = '0';
      if (tip) tip.hidden = true;
    };
    const showHover = evt => {
      if (!curveMeta || !hover || !tip) return;
      const rect = svg.getBoundingClientRect();
      const t = timeFrom(evt);
      const f = T.frameAt(result, t);
      const vx = curveMeta.L + (t / curveMeta.end) * (curveMeta.W - curveMeta.L - curveMeta.R);
      const vy = (evt.clientY - rect.top) / rect.height * curveMeta.H;
      let best = null;
      for (const k of ['food', 'wood', 'gold', 'stone']) {
        const yy = curveMeta.TOP + (1 - f.stock[k] / curveMeta.max) * (curveMeta.H - curveMeta.TOP - curveMeta.BOT);
        const d = Math.abs(vy - yy);
        if (!best || d < best.d) best = { k, d, v: f.stock[k] };
      }
      if (!best || best.d > 18) { hideHover(); return; }
      hover.setAttribute('x1', vx);
      hover.setAttribute('x2', vx);
      hover.style.opacity = '1';
      tip.innerHTML = `${RES_NAMES[best.k]} <b>${fmt(best.v)}</b> · ${fmtTime(t)}`;
      tip.hidden = false;
      let left = evt.clientX + 14;
      let top = evt.clientY - 34;
      const w = tip.offsetWidth || 130;
      if (left + w + 12 > window.innerWidth) left = evt.clientX - w - 14;
      if (top < 8) top = evt.clientY + 16;
      tip.style.left = `${Math.max(8, left)}px`;
      tip.style.top = `${top}px`;
    };
    let down = false;
    hit.addEventListener('pointerdown', evt => {
      down = true;
      hit.setPointerCapture(evt.pointerId);
      hideHover();
      setPlayhead(timeFrom(evt));
    });
    hit.addEventListener('pointermove', evt => {
      if (down) { setPlayhead(timeFrom(evt)); return; }
      showHover(evt);
    });
    hit.addEventListener('pointerup', () => { down = false; });
    hit.addEventListener('pointercancel', () => { down = false; });
    hit.addEventListener('pointerleave', hideHover);
  }

  /* ---------- 表单 ---------- */

  function poolOptions(selected) {
    return T.POOL_ORDER
      .filter(id => id !== 'idle' && (id === 'build' || id === 'farm' || id === 'wood' || id === 'gold' || id === 'stone' || ui.input.pools[id]?.enabled))
      .map(id => `<option value="${id}" ${selected === id ? 'selected' : ''}>${id === 'build' ? '建筑池（待命）' : poolName(id)}</option>`)
      .join('');
  }

  function syncSettings() {
    const set = (id, value) => { const el = $('#' + id); if (el) el.value = value; };
    set('planStartVillagers', ui.input.startVillagers);
    set('planStartFood', ui.input.startFood);
    set('planStartWood', ui.input.startWood);
    set('planStartGold', ui.input.startGold);
    set('planStartStone', ui.input.startStone);
    set('planHouseCap', ui.input.houseCap);
    set('planEff', Math.round(ui.input.efficiency * 100));
    set('planAutoStop', ui.autoStop);
    set('planSheep', ui.input.pools.sheep.count);
    set('planBerries', ui.input.pools.berries.count);
    set('planDeer', ui.input.pools.deer.count);
    set('planBoar', ui.input.pools.boar.count);
    const check = (id, value) => { const el = $('#' + id); if (el) el.checked = !!value; };
    check('planSheepOn', ui.input.pools.sheep.enabled);
    check('planBerriesOn', ui.input.pools.berries.enabled);
    check('planDeerOn', ui.input.pools.deer.enabled);
    check('planBoarOn', ui.input.pools.boar.enabled);
    check('planAutoHouse', ui.input.autoHouse);
    check('planReseed', ui.input.farmReseed);
    const start = $('#planStartPool');
    if (start) start.innerHTML = poolOptions(ui.input.startPool);
    const birth = $('#planBirthPool');
    if (birth) birth.innerHTML = poolOptions(ui.input.birthPool);
    const food = $('#planFoodTarget');
    if (food) {
      const opts = FOOD_ORDER.filter(id => id === 'farm' || ui.input.pools[id].enabled);
      const prev = (ui.foodTarget && opts.includes(ui.foodTarget)) ? ui.foodTarget
        : (food.value && opts.includes(food.value) ? food.value : opts[0]);
      food.innerHTML = opts.map(id => `<option value="${id}" ${id === prev ? 'selected' : ''}>${poolName(id)}</option>`).join('');
      ui.foodTarget = prev;
    }
    const eff = $('#planEffValue');
    if (eff) eff.textContent = `${Math.round(ui.input.efficiency * 100)}%`;
    const auto = $('#planAutoLabel');
    if (auto) auto.textContent = `自动补到 ${ui.autoStop} 村后停`;
  }

  function readSettings() {
    const val = id => Number($('#' + id)?.value || 0);
    const builds = (ui.input.builds || []).map(b => ({ ...b, cost: { ...b.cost } }));
    ui.autoStop = Math.round(clamp(val('planAutoStop'), 3, 30));
    const ages = ui.input.ages || { feudal: null, castle: null, imperial: null };
    const input = T.createTimeline({
      builds,
      ages,
      ageMode: ui.input.ageMode === 'actual' ? 'actual' : 'assume',
      techs: { ...(ui.input.techs || {}) },
      farmTech: ui.input.farmTech || 'none',
      techPlan: [...(ui.input.techPlan || [])],
      tcTechPlan: (ui.input.tcTechPlan || []).map(item => ({ id: item.id, at: item.at })),
      horizonMinutes: 45,
      startVillagers: val('planStartVillagers'),
      startFood: val('planStartFood'),
      startWood: val('planStartWood'),
      startGold: val('planStartGold'),
      startStone: val('planStartStone'),
      houseCap: val('planHouseCap'),
      efficiency: val('planEff') / 100,
      startPool: $('#planStartPool')?.value || 'meat',
      birthPool: $('#planBirthPool')?.value || 'meat',
      autoTrain: true,
      autoHouse: $('#planAutoHouse')?.checked !== false,
      farmReseed: $('#planReseed')?.checked !== false,
      stopAtPop: ui.autoStop,
      trainingHoldUntil: 0,
      stopTrainingAt: null,
      birthTargets: {},
      manualBirths: [],
      moves: [],
      pools: {
        sheep: { enabled: $('#planSheepOn')?.checked !== false, count: val('planSheep') },
        berries: { enabled: $('#planBerriesOn')?.checked !== false, count: val('planBerries') },
        deer: { enabled: !!$('#planDeerOn')?.checked, count: val('planDeer') },
        boar: { enabled: !!$('#planBoarOn')?.checked, count: val('planBoar') }
      }
    });
    ui.input = input;
    ui.stopped = false;
    ui.moveRows = [];
    ui.boardEnd = 175;
    playhead = 0;
    simulate();
    renderAll();
    toast('开局参数已更新，方案重新推演');
  }

  function bindSettings() {
    const panel = $('#planSettings');
    if (!panel) return;
    panel.addEventListener('change', evt => {
      if (evt.target.matches('input,select')) readSettings();
    });
    const eff = $('#planEff');
    if (eff) eff.addEventListener('input', () => {
      const v = $('#planEffValue');
      if (v) v.textContent = `${eff.value}%`;
    });
    const reseed = $('#planReseed');
    if (reseed) reseed.addEventListener('change', () => {
      ui.input.farmReseed = !!reseed.checked;
      const cardCb = $('#planFarmReseed');
      if (cardCb) cardCb.checked = !!reseed.checked;
      simulate();
      renderAll();
    });
    const reset = $('#planReset');
    if (reset) reset.onclick = () => resetPlan();
    const extend = $('#planExtend');
    if (extend) extend.onclick = () => extendPlan();
    const help = $('#planHelp');
    if (help) help.onclick = openHelp;
  }

  /* ---------- 页面和模式 ---------- */

  const HELP_HTML = `
    <h3>怎么用</h3>
    <ol>
      <li>先在左侧设置起始村民、资源与房屋上限；采集效率默认 90%。</li>
      <li>在「建筑计划」「科技计划」「军事计划」中添加计划，按需设置触发条件、来源/建造人数或完成时刻。</li>
      <li>拖动资源池图标分配村民；点时间轴行或拖资源曲线移动播放头。</li>
    </ol>
    <h3>几条规则</h3>
    <ul>
      <li>建筑/科技计划到条件会自动开始；指定时刻不满足会拒绝，时代/点下升级不满足会等待。</li>
      <li>军事目标批次优先；持续订单只填空闲队列，不会挤占目标批次的最晚开始。</li>
      <li>资源、人口、建筑或前置不足时会等待或提示；系统不会自动补建军事建筑。</li>
    </ul>
    <h3>边界</h3>
    <p>这是开局经济账本，不模拟战斗、移动、市场、文明独特科技与采集点距离；单位升级只作为训练解锁条件。</p>`;

  function shell() {
    const view = $('#timelineView');
    if (!view) return;
    view.className = 'mode-view plan-page';
    view.innerHTML = `
      <div class="plan-toolbar">
        <div>
          <div class="plan-eyebrow">AGE OF EMPIRES II · OPENING PLAN</div>
          <h2 class="plan-h2">开局时间轴</h2>
        <p class="plan-sub">从 3 村补到 9 村；任意秒可插入调配；改历史行会重算后续。</p>
        </div>
        <div class="plan-actions">
          <span class="plan-clock" id="planClock">0:00</span>
          <button type="button" class="plan-btn" id="planInsert">◆ 插入调配节点</button>
          <button type="button" class="plan-btn" id="planExtend">＋25 秒</button>
          <button type="button" class="plan-btn ghost" id="planReset">重置</button>
          <button type="button" class="plan-btn ghost" id="planHelp">说明</button>
        </div>
      </div>
      <details class="plan-settings" id="planSettings">
        <summary>开局参数 <span>起始资源 / 采集点 / 效率 / 目标</span></summary>
        <div class="plan-settings-grid">
          <label>起始村民<input id="planStartVillagers" type="number" min="1" max="30" step="1"></label>
          <label>起始食物<input id="planStartFood" type="number" min="0" max="5000" step="1"></label>
          <label>起始木材<input id="planStartWood" type="number" min="0" max="5000" step="1"></label>
          <label>起始黄金<input id="planStartGold" type="number" min="0" max="5000" step="1"></label>
          <label>起始石头<input id="planStartStone" type="number" min="0" max="5000" step="1"></label>
          <label>房屋上限<input id="planHouseCap" type="number" min="1" max="200" step="1"></label>
          <label>效率 %<input id="planEff" type="number" min="60" max="110" step="1"></label>
          <label>起始采集池<select id="planStartPool"></select></label>
          <label>新生村民默认去<select id="planBirthPool"></select></label>
          <label>羊数量<input id="planSheep" type="number" min="0" max="20" step="1"></label>
          <label>浆果堆数<input id="planBerries" type="number" min="0" max="20" step="1"></label>
          <label>鹿数量<input id="planDeer" type="number" min="0" max="20" step="1"></label>
          <label>野猪数量<input id="planBoar" type="number" min="0" max="20" step="1"></label>
          <div class="plan-settings-note">肉池 = 羊×100 + 鹿×100 + 野猪×340；采集率为加权平均，默认鹿/野猪启用。</div>
        </div>
        <div class="plan-settings-checks">
          <label><input id="planSheepOn" type="checkbox"> 启用羊</label>
          <label><input id="planBerriesOn" type="checkbox"> 启用浆果</label>
          <label><input id="planDeerOn" type="checkbox"> 启用鹿</label>
          <label><input id="planBoarOn" type="checkbox"> 启用野猪</label>
          <label><input id="planAutoHouse" type="checkbox"> 自动建房</label>
          <label><input id="planReseed" type="checkbox"> 农田补种</label>
          <span class="plan-eff" id="planEffValue">90%</span>
        </div>
      </details>
    <section class="plan-card">
      <div class="plan-card-head">
        <h3>建筑计划 <span>2.5 定时开工 · 4.5 临时建造池</span></h3>
      </div>
      <div class="plan-builds" id="planBuilds"></div>
      <div class="plan-hint">启用后达到条件会自动抽人；可添加同建筑多计划、设建造人数与完成去向。</div>
    </section>
      <section class="plan-card" id="planTechCard">
        <div class="plan-card-head">
          <h3>科技计划 <span>按触发条件研究 · 占用对应建筑</span></h3>
        </div>
        <div class="plan-tech-add">
          <button type="button" id="planTechAdd">＋ 添加科技</button>
          <span class="plan-tech-buildings" id="planTechBuildings"></span>
        </div>
        <div class="plan-tech-list" id="planTechList"></div>
        <div class="plan-hint">按建筑分组；前置、时代或建筑不满足时会等待；每座建筑一个研究位。</div>
      </section>
      <div class="plan-summary" id="planSummary"></div>
      <section class="plan-card">
        <div class="plan-card-head">
          <h3>交互图 <span>时间轴 → TC → 四资源池 + 建造池</span></h3>
          <div class="plan-food-target">食物目标
            <select id="planFoodTarget" aria-label="拖入食物时的具体来源"></select>
            <span id="planFoodComp"></span>
          </div>
        </div>
        <div class="plan-board-flex">
          <div class="plan-scroll">
            <div class="plan-head">
              <div>时间 ↓</div>
              <div>TC / 村民 <small>右侧色块=出生时去向</small></div>
              <div>食物 <small>肉 / 果 / 田</small></div>
              <div>木材</div><div>黄金</div><div>石头</div><div>建造池<small>施工「工」/ 待命「闲」</small></div>
            </div>
            <div class="plan-board" id="planBoard">
              <div class="plan-playhead" id="planPlayhead"></div>
            </div>
          </div>
          <div class="plan-alloc-tags" id="planAllocTags">
            <div class="plan-alloc-tags-head">调配事件</div>
          </div>
        </div>
        <div class="plan-scroll-hint">← 左右滑动交互图，查看黄金 / 石头 / 建造池 →</div>
        <div class="plan-selection-bar" id="planSelectionBar" hidden></div>
        <div class="plan-hint">图标 = 村民；拖到其他池 = 调配；灰色 = 闲置；工 = 施工；色块 = 出生去向。</div>
          <span class="plan-alert-legend"><i style="background:#d96b5b"></i>肉耗尽/缺食物 <i style="background:#e08b6e"></i>建造资源不足 <i style="background:#8aa6c4"></i>建造等待村民 <i style="background:#d8b56a"></i>木材不足 <i style="background:#c99a55"></i>闲置 · 点击左轴圆点看时间/原因，双击打开调配弹窗</span>
        </div>

      </section>
      <details class="plan-card plan-farm-card" id="planFarmDetails">
        <summary class="plan-card-head">
          <h3>农田 <span>60 木材 / 8 秒 · 按块记录剩余食物</span></h3>
        </summary>
        <div class="plan-farm-body">
          <div id="planFarmSummary" class="plan-farm-summary"></div>
          <label class="plan-farm-toggle"><input id="planFarmReseed" type="checkbox"> 自动复耕</label>
          <div class="plan-hint">自动复耕默认开启；木材不足会等待；农田多于农夫时优先耕种剩余食物最少的田。</div>
        </div>
      </details>
      <section class="plan-card" id="planMilitaryCard">
        <div class="plan-card-head">
          <h3>军事计划 <span>目标式陆战单位 · 6 类军事建筑</span></h3>
        </div>
        <div class="plan-mil-add">
          <select id="planMilMode" aria-label="军事计划类型">
            <option value="target">目标批次</option>
            <option value="order">持续订单</option>
          </select>
          <select id="planMilUnit" aria-label="选择要训练的兵种"></select>
          <label class="plan-mil-new" id="planMilTargetFields">目标 <input data-mil-new="qty" id="planMilQty" type="number" min="1" max="50" step="1" value="3" title="需要几个"> 个，在 <input data-mil-new="target" id="planMilTarget" type="text" value="8:00" title="目标完成时刻"> 前完成</label>
          <label class="plan-mil-new" id="planMilOrderFields" hidden>从 <input data-mil-new="start" id="planMilStart" type="text" value="5:00" title="开始训练的模拟时刻"> 开始，到 <input data-mil-new="end" id="planMilEnd" type="text" placeholder="不截止" title="可选：最后一次开训的截止时刻"> 截止</label>
          <button type="button" id="planMilAdd">＋ 添加军事目标</button>
          <span class="plan-mil-gate" id="planMilGate"></span>
          <label class="plan-mil-auto"><input type="checkbox" id="planMilAutoUpgrades" checked> 升级科技自动排入</label>
          <span class="plan-mil-count" id="planMilCount"></span>
        </div>
        <div class="plan-mil-upgrades" id="planMilUpgrades"></div>
        <div class="plan-mil-list" id="planMilList"></div>
        <div class="plan-mil-gantt-card">
          <div class="plan-mil-gantt-head">
            <h4>军事生产甘特</h4>
            <span>每座军事建筑一条队列 · 单位训练与研究共用 site</span>
            <em id="planMilGanttCount"></em>
          </div>
          <div class="plan-mil-gantt" id="planMilGantt"></div>
          <div class="plan-mil-gantt-info" id="planMilGanttInfo">点击色条查看任务详情；播放头随上方时间轴同步。</div>
          <div class="plan-mil-gantt-legend">
            <span><i style="background:#c78b6b"></i>单位训练</span>
            <span><i style="background:#6f8fb8"></i>科技研究</span>
            <span><span class="mg-legend-target"></span>目标线</span>
            <span><span class="mg-legend-order"></span>订单窗口</span>
            <span><i style="background:#f1d48a;width:2px"></i>播放头</span>
          </div>
        </div>
        <div class="plan-hint">目标批次：数量 + 完成时刻，自动反推开始；持续订单：开始 + 可选截止，持续训练。目标批次优先，订单让出目标最晚开始；升级勾选会自动排入科技。缺军事建筑会拒绝，请先在建筑计划中添加。</div>
      </section>
      <div class="plan-alloc-overlay" id="planAllocOverlay" hidden>
        <div class="plan-alloc-dialog" role="dialog" aria-modal="true" aria-labelledby="planAllocTitle">
          <h3 id="planAllocTitle">调配事件 · <span id="planAllocTime">0:00</span></h3>
          <div class="plan-alloc-sub">编辑该时刻的调配，保存后才会写入时间轴；关闭不会保存。</div>
          <div class="plan-alloc-snapshot" id="planAllocSnapshot"></div>
          <div class="plan-alloc-rows" id="planAllocRows"></div>
          <div class="plan-alloc-actions">
            <button type="button" class="plan-alloc-add" id="planAllocAdd">+ 添加一条调配</button>
            <span class="plan-alloc-spacer"></span>
            <button type="button" class="plan-alloc-cancel" id="planAllocCancel">关闭（不保存）</button>
            <button type="button" class="plan-alloc-save" id="planAllocSave">保存</button>
          </div>
        </div>
      </div>
      <section class="plan-card plan-build-chart-card">
        <details id="planBuildChartDetails">
          <summary><h3>建筑科技甘特</h3><small>Y=时间 · 建筑条宽=工人数 · 蓝色条=科技研究 · 点击长条看详情</small></summary>
          <div id="planBuildChart" class="plan-build-chart"></div>
          <div id="planBuildChartInfo" class="plan-build-chart-info">点击长条查看建筑/科技详情</div>
        </details>
      </section>
      <section class="plan-card">
        <div class="plan-card-head"><h3>资源曲线 <span>横轴独立 · 逐秒账本</span></h3></div>
        <div id="planCurve" class="plan-curve"></div>
      </section>
      <div class="plan-assign" id="planAssign"></div>
      <div class="plan-pool-tip" id="planPoolTip" hidden></div>
      <div class="plan-pool-tip" id="planAlertTip" hidden></div>
      <div class="plan-move-tip" id="planMoveTip" hidden></div>
      <div class="plan-curve-tip" id="planCurveTip" hidden></div>
      <section class="plan-card plan-warn-card">
        <div class="plan-card-head"><h3>异常与提醒</h3></div>
        <div id="planWarnings"></div>
      </section>`;
    const dlg = $('#timelineHelpDialog');
    if (dlg) {
      const body = dlg.querySelector('.dialog-body');
      if (body) body.innerHTML = HELP_HTML;
    }
  }

  function bindShell() {
    bindSettings();
    bindBuilds();
    bindFarmCard();
    bindTechs();
    bindMilitary();
    const insert = $('#planInsert');
    if (insert) insert.onclick = () => openAllocModal(playhead);
    const buildDetails = $('#planBuildChartDetails');
    if (buildDetails) buildDetails.addEventListener('toggle', () => {
      if (buildDetails.open) renderBuildChart();
    });
    const allocAdd = $('#planAllocAdd');
    if (allocAdd) allocAdd.onclick = () => {
      allocDraftRows.push({ from: activeFoodPool(), to: 'wood', count: 1 });
      renderAllocRows();
      renderAllocSnapshot(allocDraftTime);
    };
    const allocSave = $('#planAllocSave');
    if (allocSave) allocSave.onclick = saveAllocModal;
    const allocCancel = $('#planAllocCancel');
    if (allocCancel) allocCancel.onclick = closeAllocModal;
    const allocOverlay = $('#planAllocOverlay');
    if (allocOverlay) allocOverlay.addEventListener('pointerdown', evt => {
      if (evt.target === allocOverlay) closeAllocModal();
    });
    const food = $('#planFoodTarget');
    if (food) food.onchange = () => {
      ui.foodTarget = food.value;
      scheduleSave();
    };
    const view = $('#timelineView');
    if (view) {
      view.addEventListener('keydown', evt => {
        if (evt.key !== 'Escape') return;
        closePlusMenu();
        hideAlertTip();
        closeAllocModal();
      });
    }
    document.addEventListener('pointerdown', evt => {
      if (!evt.target.closest('.plan-plus') && !evt.target.closest('.plan-plus-menu')) closePlusMenu();
      if (!evt.target.closest('.plan-move-anchor') && !evt.target.closest('#planMoveTip')) hideMoveTip(true);
      if (!evt.target.closest('.plan-alert-dot') && !evt.target.closest('#planAlertTip')) hideAlertTip();
    });
  }

  function setMode(mode, persist = true) {
    activeMode = 'timeline';
    document.body.dataset.mode = 'timeline';
    const time = $('#timelineView');
    if (time) time.hidden = false;
    if (persist) localStorage.setItem(MODE_KEY, 'timeline');
    requestAnimationFrame(() => { if (result) renderCurve(); });
  }

  function bindMode() {
    setMode('timeline', false);
  }

  function resetPlan() {
    ui = fresh();
    playhead = 0;
    selected.clear();
    simulate();
    renderAll();
    setMode('timeline');
    toast('已恢复默认 3→9 方案');
  }

  function openHelp() {
    const dlg = $('#timelineHelpDialog');
    if (!dlg) return;
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
  }

  function init() {
    injectCss();
    ui = load();
    playhead = ui.playhead || 0;
    shell();
    bindShell();
    bindMode();
    simulate();
    if (playhead > ui.boardEnd) playhead = ui.boardEnd;
    renderAll();
  }

  window.TimelineUI = { reset: resetPlan, openHelp, setMode };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
