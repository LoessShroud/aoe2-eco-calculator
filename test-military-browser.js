#!/usr/bin/env node
'use strict';

/*
 * 军事计划卡浏览器冒烟测试：兵营 -> 民兵。
 * 前置：外部 Chrome 以 --remote-debugging-port=9222 启动；
 * 运行：node test-military-browser.js
 */

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const CDP_BASE = `http://127.0.0.1:${Number(process.env.CDP_PORT || 9222)}`;
const FILE = path.resolve(__dirname, 'AoE2-经济调配计算器.html');
const OUT_DIR = path.resolve(__dirname, 'test-output');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function cdpFetch(pathname, options = {}) {
  const res = await fetch(CDP_BASE + pathname, options);
  if (!res.ok) throw new Error(`CDP HTTP ${res.status}: ${pathname}`);
  return res;
}

async function createTarget() {
  const res = await cdpFetch('/json/new?about:blank', { method: 'PUT' });
  return res.json();
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const pending = new Map();
    const eventWaiters = new Map();
    let nextId = 1;
    const api = {
      ws,
      send(method, params = {}) {
        return new Promise((resolveSend, rejectSend) => {
          const id = nextId++;
          pending.set(id, { resolve: resolveSend, reject: rejectSend });
          ws.send(JSON.stringify({ id, method, params }));
        });
      },
      waitEvent(method, timeout = 15000) {
        return new Promise((resolveWait, rejectWait) => {
          const list = eventWaiters.get(method) || [];
          const timer = setTimeout(() => {
            const idx = list.indexOf(entry);
            if (idx >= 0) list.splice(idx, 1);
            rejectWait(new Error(`Timed out waiting for ${method}`));
          }, timeout);
          const entry = { resolve: value => { clearTimeout(timer); resolveWait(value); } };
          list.push(entry);
          eventWaiters.set(method, list);
        });
      },
      close() { try { ws.close(); } catch (_) {} }
    };
    ws.addEventListener('open', () => resolve(api), { once: true });
    ws.addEventListener('error', event => reject(new Error(`WebSocket error: ${event.message || 'unknown'}`)), { once: true });
    ws.addEventListener('message', event => {
      let msg;
      try { msg = JSON.parse(String(event.data)); } catch (_) { return; }
      if (msg.id) {
        const entry = pending.get(msg.id);
        if (!entry) return;
        pending.delete(msg.id);
        if (msg.error) entry.reject(new Error(`${msg.error.message || 'CDP error'} (${msg.error.code || '?'})`));
        else entry.resolve(msg.result);
        return;
      }
      if (msg.method) {
        const list = eventWaiters.get(msg.method);
        if (list && list.length) {
          const entry = list.shift();
          if (!list.length) eventWaiters.delete(msg.method);
          entry.resolve(msg.params);
        }
      }
    });
  });
}

async function main() {
  const version = await (await cdpFetch('/json/version')).json();
  console.log(`Chrome: ${version.Browser}`);
  const target = await createTarget();
  const cdp = await connect(target.webSocketDebuggerUrl);
  const errors = [];
  cdp.ws.addEventListener('message', event => {
    try {
      const msg = JSON.parse(String(event.data));
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params && msg.params.exceptionDetails;
        errors.push((d && (d.exception?.description || d.text)) || 'Runtime exception');
      }
      if (msg.method === 'Log.entryAdded') {
        const e = msg.params && msg.params.entry;
        if (e && e.level === 'error' && !/favicon/i.test(e.text || '')) errors.push(e.text || 'console error');
      }
    } catch (_) {}
  });

  const evaluate = async expression => {
    const result = await cdp.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true, userGesture: true
    });
    if (result.exceptionDetails) {
      const d = result.exceptionDetails;
      throw new Error(d.exception?.description || d.text || 'Runtime.evaluate failed');
    }
    return result.result ? result.result.value : undefined;
  };
  const screenshot = async name => {
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const file = path.join(OUT_DIR, name);
    fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
    return file;
  };

  try {
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false
    });

    let load = cdp.waitEvent('Page.loadEventFired', 20000);
    await cdp.send('Page.navigate', { url: pathToFileURL(FILE).href });
    await load;
    load = cdp.waitEvent('Page.loadEventFired', 20000);
    await evaluate(`localStorage.removeItem('aoe2-plan-v5'); true`);
    await cdp.send('Page.reload', { ignoreCache: true });
    await load;
    await sleep(1200);

    const fixture = await evaluate(`(() => {
      const raw = localStorage.getItem('aoe2-plan-v5');
      if (!raw) return { ok: false, why: 'no saved state' };
      const st = JSON.parse(raw);
      const base = (st.input.builds || []).find(b => b.id === 'lumber1') || {};
      st.input.builds = (st.input.builds || []).filter(b => !String(b.id).startsWith('barracks'));
      st.input.builds.push({
        ...base, id: 'barracks1', name: '兵营', cost: {}, time: 1, age: 'dark',
        enabled: true, visible: true, auto: false, trigger: 'time', start: 0,
        from: 'meat', count: 1, qty: 1, returnTarget: 'source',
        kind: 'military', requires: []
      });
      st.input.builds.push({
        ...base, id: 'barracks2', name: '兵营', cost: {}, time: 1, age: 'dark',
        enabled: true, visible: true, auto: false, trigger: 'time', start: 0,
        from: 'meat', count: 1, qty: 1, returnTarget: 'source',
        kind: 'military', requires: []
      });
      st.input.builds.push({
        ...base, id: 'mining1', name: '采矿场', cost: {}, time: 1, age: 'dark',
        enabled: true, visible: true, auto: false, trigger: 'time', start: 0,
        from: 'meat', count: 1, qty: 1, returnTarget: 'source',
        kind: 'economic', requires: []
      });
      st.input.militaryPlan = [];
      st.input.ages = { ...(st.input.ages || {}), feudal: 200, castle: null, imperial: null };
      st.input.ageMode = 'actual';
      st.input.startFood = 1000;
      st.input.startWood = 1000;
      st.input.startGold = 1000;
      st.input.startStone = 500;
      st.input.houseCap = 10;
      st.input.autoTrain = false;
      st.input.autoHouse = false;
      st.input.stopAtPop = 3;
      // 这个 fixture 只验证军事目标可行性；保留一个远期出生槽，避免 load()
      // 因 manualBirths 为空而回填默认 25/50/75 出生档案。
      st.input.manualBirths = [{ time: 7000, target: 'meat', inherit: false }];
      st.input.moves = [];
      st.input.birthTargets = {};
      st.stopped = true;
      st.autoCancel = { house: true };
      st.playhead = 10;
      st.boardEnd = 175;
      localStorage.setItem('aoe2-plan-v5', JSON.stringify(st));
      return { ok: true };
    })()`);
    if (!fixture.ok) throw new Error('could not prepare military fixture: ' + fixture.why);
    load = cdp.waitEvent('Page.loadEventFired', 20000);
    await cdp.send('Page.reload', { ignoreCache: true });
    await load;
    await sleep(1200);

    const empty = await evaluate(`(() => ({
      card: !!document.querySelector('#planMilitaryCard'),
      add: document.querySelector('#planMilAdd')?.textContent || '',
      units: Array.from(document.querySelectorAll('#planMilUnit option')).map(o => o.value),
      rows: document.querySelectorAll('#planMilList .plan-mil-row').length,
      count: document.querySelector('#planMilCount')?.textContent || '',
      state: document.querySelector('#planMilList .plan-mil-state')?.textContent || '',
      gate: document.querySelector('#planMilGate')?.textContent || '',
      addDisabled: !!document.querySelector('#planMilAdd')?.disabled,
      ganttRows: document.querySelectorAll('#planMilGantt .mg-row').length,
      ganttBars: document.querySelectorAll('#planMilGantt .mg-bar').length,
      ganttLabels: Array.from(document.querySelectorAll('#planMilGantt .mg-row-label')).map(t => t.textContent),
      ganttInfo: document.querySelector('#planMilGanttInfo')?.textContent || '',
      ganttCount: document.querySelector('#planMilGanttCount')?.textContent || ''
    }))()`);
    console.log('empty:', JSON.stringify(empty));
    if (!empty.card) throw new Error('military card did not render');
    if (!empty.add.includes('添加军事目标')) throw new Error('military add button text mismatch');
    if (empty.rows !== 0) throw new Error(`expected no military plan, got ${empty.rows}`);
    if (empty.units.length !== 14) throw new Error(`expected 14 unit family options, got ${empty.units.join(',')}`);
    if (empty.addDisabled || !empty.gate.includes('可在')) throw new Error('expected add gate to allow militia: ' + JSON.stringify(empty));
    if (empty.ganttRows < 2) throw new Error('military gantt should show both built barracks rows: ' + JSON.stringify(empty));
    if (empty.ganttBars !== 0) throw new Error('military gantt should have no tasks before adding plan: ' + JSON.stringify(empty));
    if (!empty.ganttInfo.includes('暂无')) throw new Error('military gantt empty info missing: ' + JSON.stringify(empty));
    if (!empty.ganttCount.includes('2 座')) throw new Error('military gantt should count two sites: ' + JSON.stringify(empty));
    if (!empty.ganttLabels.some(t => t.includes('兵营 #1')) || !empty.ganttLabels.some(t => t.includes('兵营 #2'))) {
      throw new Error('military gantt rows should be numbered per building type: ' + JSON.stringify(empty.ganttLabels));
    }
    for (const id of ['militia','spear','archer','skirm','scout']) {
      if (!empty.units.includes(id)) throw new Error(`missing unit option ${id}`);
    }

    await evaluate(`(() => {
      const sel = document.querySelector('#planMilUnit');
      sel.value = 'archer'; sel.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await sleep(150);
    const blocked = await evaluate(`(() => ({
      gate: document.querySelector('#planMilGate')?.textContent || '',
      disabled: !!document.querySelector('#planMilAdd')?.disabled
    }))()`);
    console.log('blocked:', JSON.stringify(blocked));
    if (!blocked.disabled || !blocked.gate.includes('靶场')) throw new Error('archer without archery should be gated: ' + JSON.stringify(blocked));
    await evaluate(`(() => {
      const sel = document.querySelector('#planMilUnit');
      sel.value = 'militia'; sel.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await sleep(150);
    await evaluate(`(() => {
      const t = document.querySelector('#planMilTarget');
      t.value = '9:00'; t.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await sleep(150);
    await evaluate(`document.querySelector('#planMilAdd').click(); true`);
    await sleep(500);
    const added = await evaluate(`(() => ({
      rows: document.querySelectorAll('#planMilList .plan-mil-row').length,
      text: document.querySelector('#planMilList .plan-mil-row')?.innerText || '',
      state: document.querySelector('#planMilList .plan-mil-state')?.textContent || '',
      count: document.querySelector('#planMilCount')?.textContent || '',
      gate: document.querySelector('#planMilGate')?.textContent || '',
      ganttRows: document.querySelectorAll('#planMilGantt .mg-row').length,
      ganttBars: document.querySelectorAll('#planMilGantt .mg-bar').length,
      ganttText: Array.from(document.querySelectorAll('#planMilGantt .mg-bar')).map(b => b.getAttribute('data-mg-name')).join('|'),
      ganttTargets: document.querySelectorAll('#planMilGantt .mg-target').length,
      ganttPlayhead: !!document.querySelector('#planMilGanttHeadLine'),
      ganttInfo: document.querySelector('#planMilGanttInfo')?.textContent || ''
    }))()`);
    console.log('added:', JSON.stringify(added));
    if (added.rows !== 1) throw new Error(`expected 1 military row, got ${added.rows}`);
    if (!added.text.includes('民兵') || !added.text.includes('60 食物') || !added.text.includes('20 黄金')) throw new Error('military row cost/name missing');
    if (!added.text.includes('目标') || !added.text.includes('9:00')) throw new Error('target fields missing: ' + added.text);
    if (!added.state.includes('目标') && !added.state.includes('最晚')) throw new Error(`expected wait_target state at 0:10, got ${added.state}`);
    if (!added.count.includes('兵营 2')) throw new Error(`barracks count missing: ${added.count}`);
    if (added.ganttBars < 1 || !added.ganttText.includes('民兵')) throw new Error('military gantt should show militia bars: ' + JSON.stringify(added));
    if (!added.ganttInfo.includes('项军事任务')) throw new Error('military gantt task info missing: ' + JSON.stringify(added));
    if (added.ganttTargets < 1 || !added.ganttPlayhead) throw new Error('military gantt should show target line and playhead: ' + JSON.stringify(added));
    const clickedBar = await evaluate(`(() => {
      const bar = document.querySelector('#planMilGantt .mg-bar');
      if (!bar) return { ok: false };
      bar.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return { ok: true, info: document.querySelector('#planMilGanttInfo')?.textContent || '' };
    })()`);
    if (!clickedBar.ok || !clickedBar.info.includes('兵营 第 1 座') || !clickedBar.info.includes('民兵')) {
      throw new Error('military gantt bar click should show detail: ' + JSON.stringify(clickedBar));
    }

    await evaluate(`(() => {
      const input = document.querySelector('[data-mil-field="target"]');
      input.value = '1:00';
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await sleep(400);
    const retuned = await evaluate(`(() => ({
      state: document.querySelector('#planMilList .plan-mil-state')?.textContent || '',
      value: document.querySelector('[data-mil-field="target"]')?.value || '',
      gate: document.querySelector('#planMilGate')?.textContent || ''
    }))()`);
    console.log('retuned:', JSON.stringify(retuned));
    if (retuned.value !== '9:00') throw new Error(`early target should be reverted, got ${retuned.value}`);
    if (!retuned.state.includes('最晚')) throw new Error(`state should remain wait_target, got ${retuned.state}`);

    await evaluate(`(() => {
      const card = document.querySelector('#planMilitaryCard');
      if (card) window.scrollTo(0, Math.max(0, card.getBoundingClientRect().top + window.scrollY - 160));
      return true;
    })()`);
    await sleep(200);
    const shot = await screenshot('military-plan.png');

    await evaluate(`document.querySelector('#planMilList [data-mil-action="remove"]').click(); true`);
    await sleep(400);
    const removed = await evaluate(`(() => ({
      rows: document.querySelectorAll('#planMilList .plan-mil-row').length,
      count: document.querySelector('#planMilCount')?.textContent || ''
    }))()`);
    console.log('removed:', JSON.stringify(removed));
    if (removed.rows !== 0) throw new Error('remove military plan failed');

    // 第二个目标：封建长矛兵，验证兵种下拉与行信息
    await evaluate(`(() => {
      const sel = document.querySelector('#planMilUnit');
      sel.value = 'spear';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('#planMilAdd').click();
      return true;
    })()`);
    await sleep(500);
    const spearRow = await evaluate(`(() => ({
      rows: document.querySelectorAll('#planMilList .plan-mil-row').length,
      text: Array.from(document.querySelectorAll('#planMilList .plan-mil-row')).map(r => r.innerText).join('\\n'),
      gate: document.querySelector('#planMilGate')?.textContent || '',
      disabled: !!document.querySelector('#planMilAdd')?.disabled
    }))()`);
    console.log('spearRow:', JSON.stringify(spearRow));
    if (spearRow.rows !== 1) throw new Error(`expected 1 spear row, got ${spearRow.rows}`);
    if (!spearRow.text.includes('长矛兵')) throw new Error('spear name missing: ' + spearRow.text);
    if (!spearRow.text.includes('35 食物') || !spearRow.text.includes('25 木材')) throw new Error('spear cost missing: ' + spearRow.text);
    if (!spearRow.text.includes('需封建时代') && !spearRow.text.includes('目标')) throw new Error('spear state missing: ' + spearRow.text);

    const upgradeUi = await evaluate(`(() => {
      const sel = document.querySelector('#planMilUnit');
      sel.value = 'militia'; sel.dispatchEvent(new Event('change', { bubbles: true }));
      const box = document.querySelector('#planMilUpgrades input[value="maa"]');
      if (box) { box.checked = true; box.dispatchEvent(new Event('change', { bubbles: true })); }
      return {
        hasBox: !!box,
        gate: document.querySelector('#planMilGate')?.textContent || '',
        disabled: !!document.querySelector('#planMilAdd')?.disabled,
        labels: Array.from(document.querySelectorAll('#planMilUpgrades label')).map(l => l.textContent.trim())
      };
    })()`);
    console.log('upgradeUi:', JSON.stringify(upgradeUi));
    if (!upgradeUi.hasBox) throw new Error('militia family should expose upgrade checkboxes');
    if (upgradeUi.disabled) throw new Error('upgrade checkbox should allow add gate (auto-plan upgrades): ' + JSON.stringify(upgradeUi));

    const upgradeChain = await evaluate(`(() => {
      const sel = document.querySelector('#planMilUnit');
      sel.value = 'militia'; sel.dispatchEvent(new Event('change', { bubbles: true }));
      const boxes = () => Array.from(document.querySelectorAll('#planMilUpgrades input[data-mil-upgrade]'))
        .filter(b => b.checked).map(b => b.value);
      const two = document.querySelector('#planMilUpgrades input[value="twoHandedSwordsman"]');
      two.checked = true; two.dispatchEvent(new Event('change', { bubbles: true }));
      const afterCheck = boxes();
      const long = document.querySelector('#planMilUpgrades input[value="longSwordsman"]');
      long.checked = false; long.dispatchEvent(new Event('change', { bubbles: true }));
      const afterUncheck = boxes();
      return { afterCheck, afterUncheck };
    })()`);
    console.log('upgradeChain:', JSON.stringify(upgradeChain));
    for (const tech of ['maa', 'longSwordsman', 'twoHandedSwordsman']) {
      if (!upgradeChain.afterCheck.includes(tech)) {
        throw new Error(`checking twoHandedSwordsman should check ${tech}: ` + JSON.stringify(upgradeChain));
      }
    }
    if (upgradeChain.afterCheck.includes('champion')) throw new Error('later champion should stay unchecked: ' + JSON.stringify(upgradeChain));
    if (!upgradeChain.afterUncheck.includes('maa') || upgradeChain.afterUncheck.includes('longSwordsman')
      || upgradeChain.afterUncheck.includes('twoHandedSwordsman')) {
      throw new Error('unchecking longSwordsman should clear it and later stages only: ' + JSON.stringify(upgradeChain));
    }
    await evaluate(`(() => {
      const rm = document.querySelector('#planMilList [data-mil-action="remove"]');
      if (rm) rm.click();
      const t = document.querySelector('#planMilTarget');
      t.value = '12:00'; t.dispatchEvent(new Event('change', { bubbles: true }));
      const box = document.querySelector('#planMilUpgrades input[value="maa"]');
      if (box) { box.checked = true; box.dispatchEvent(new Event('change', { bubbles: true })); }
      return true;
    })()`);
    await sleep(400);
    await evaluate(`document.querySelector('#planMilAdd').click(); true`);
    await sleep(600);
    const upgraded = await evaluate(`(() => ({
      rows: document.querySelectorAll('#planMilList .plan-mil-row').length,
      text: Array.from(document.querySelectorAll('#planMilList .plan-mil-row')).map(r => r.innerText).join('\\n'),
      techRows: Array.from(document.querySelectorAll('#planTechList .plan-tech-row')).map(r => r.innerText).join('\\n'),
      gate: document.querySelector('#planMilGate')?.textContent || '',
      ganttBars: document.querySelectorAll('#planMilGantt .mg-bar').length,
      ganttNames: Array.from(document.querySelectorAll('#planMilGantt .mg-bar')).map(b => b.getAttribute('data-mg-name')).join('|'),
      ganttTech: Array.from(document.querySelectorAll('#planMilGantt .mg-bar[data-mg-kind="tech"]')).map(b => b.getAttribute('data-mg-name')).join('|')
    }))()`);
    console.log('upgraded:', JSON.stringify(upgraded));
    if (upgraded.rows < 1 || !upgraded.text.includes('升级 步兵')) throw new Error('upgrade plan should record selected upgrade: ' + JSON.stringify(upgraded));
    if (!upgraded.techRows.includes('步兵')) throw new Error('upgrade tech should be added to tech plan: ' + upgraded.techRows);
    if (upgraded.ganttBars < 1 || !upgraded.ganttNames.includes('步兵')) throw new Error('military gantt should show upgraded unit bars: ' + JSON.stringify(upgraded));
    if (!upgraded.ganttTech.includes('步兵')) throw new Error('military gantt should show upgrade research on barracks row: ' + JSON.stringify(upgraded));

    await evaluate(`(() => {
      const el = document.querySelector('#planMilGantt');
      if (el) window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - 180));
      return true;
    })()`);
    await sleep(250);
    const ganttShot = await screenshot('military-gantt.png');

    // 订单式：从 4:00 开始，到 6:00 截止，持续训练民兵（夹具 3:20 到封建）。
    await evaluate(`(() => {
      const mode = document.querySelector('#planMilMode');
      mode.value = 'order'; mode.dispatchEvent(new Event('change', { bubbles: true }));
      const start = document.querySelector('#planMilStart');
      start.value = '4:00'; start.dispatchEvent(new Event('change', { bubbles: true }));
      const end = document.querySelector('#planMilEnd');
      end.value = '6:00'; end.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await sleep(250);
    const orderUi = await evaluate(`(() => ({
      mode: document.querySelector('#planMilMode')?.value,
      targetHidden: !!document.querySelector('#planMilTargetFields')?.hidden,
      orderHidden: !!document.querySelector('#planMilOrderFields')?.hidden,
      gate: document.querySelector('#planMilGate')?.textContent || '',
      disabled: !!document.querySelector('#planMilAdd')?.disabled
    }))()`);
    console.log('orderUi:', JSON.stringify(orderUi));
    if (orderUi.mode !== 'order' || !orderUi.targetHidden || orderUi.orderHidden || orderUi.disabled) {
      throw new Error('order mode should show order fields and enable add: ' + JSON.stringify(orderUi));
    }
    await evaluate(`document.querySelector('#planMilAdd').click(); true`);
    await sleep(700);
    const orderConflict = await evaluate(`(() => ({
      rows: document.querySelectorAll('#planMilList .plan-mil-row').length,
      gate: document.querySelector('#planMilGate')?.textContent || ''
    }))()`);
    console.log('orderConflict:', JSON.stringify(orderConflict));
    if (orderConflict.rows !== 1 || !orderConflict.gate.includes('会让目标批次')) {
      throw new Error('order should be rejected when it would delay a target batch: ' + JSON.stringify(orderConflict));
    }
    await evaluate(`(() => {
      const rm = document.querySelector('#planMilList [data-mil-action="remove"]');
      if (rm) rm.click();
      return true;
    })()`);
    await sleep(500);
    await evaluate(`document.querySelector('#planMilAdd').click(); true`);
    await sleep(700);
    const order = await evaluate(`(() => ({
      rows: document.querySelectorAll('#planMilList .plan-mil-row').length,
      text: Array.from(document.querySelectorAll('#planMilList .plan-mil-row')).map(r => r.innerText).join('\\n'),
      gate: document.querySelector('#planMilGate')?.textContent || '',
      ganttWindows: document.querySelectorAll('#planMilGantt .mg-order-window').length,
      ganttBars: document.querySelectorAll('#planMilGantt .mg-bar').length,
      ganttText: Array.from(document.querySelectorAll('#planMilGantt .mg-bar')).map(b => b.getAttribute('data-mg-name')).join('|')
    }))()`);
    console.log('order:', JSON.stringify(order));
    if (order.rows !== 1 || !order.text.includes('订单') || !order.text.includes('已训练')) {
      throw new Error('order row should show continuous training: ' + JSON.stringify(order));
    }
    if (order.ganttWindows < 1 || order.ganttBars < 1 || !order.ganttText.includes('步兵')) {
      throw new Error('military gantt should show order window and unit bars: ' + JSON.stringify(order));
    }
    await evaluate(`(() => {
      const el = document.querySelector('#planMilGantt');
      if (el) window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - 200));
      return true;
    })()`);
    await sleep(250);
    const orderShot = await screenshot('military-gantt-order.png');

    if (errors.length) throw new Error('browser errors: ' + errors.join(' | '));
    console.log(JSON.stringify({
      ok: true,
      empty,
      added,
      removed,
      screenshot: shot,
      ganttScreenshot: ganttShot,
      file: FILE
    }, null, 2));
  } finally {
    cdp.close();
  }
}

main().catch(err => {
  console.error('MILITARY BROWSER TEST FAILED:', err.stack || err.message || err);
  process.exit(1);
});
