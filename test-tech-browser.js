#!/usr/bin/env node
'use strict';

/*
 * 科技计划卡浏览器冒烟测试。
 * 前置：外部 Chrome 以 --remote-debugging-port=9222 启动；
 * 运行：node test-tech-browser.js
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
      const mk = (id, name, age) => ({
        ...base, id, name, cost: {}, time: 1, age,
        enabled: true, visible: true, auto: false, start: 0, from: 'meat',
        count: 1, qty: 1, returnTarget: 'source', kind: 'economic', requires: []
      });
      st.input.builds = (st.input.builds || []).filter(b => !['lumber1', 'mill1', 'mining1', 'mining2'].includes(b.id));
      st.input.builds.push(
        mk('lumber1', '伐木场', 'dark'),
        mk('mill1', '磨坊', 'dark'),
        mk('mining1', '采矿场', 'dark'),
        mk('mining2', '采矿场', 'dark')
      );
      st.input.techPlan = ['dba', 'collar', 'gm', 'sm'];
      st.input.ages = { feudal: 0, castle: null, imperial: null };
      st.input.ageMode = 'assume';
      st.input.startFood = 1000;
      st.input.startWood = 1000;
      st.input.startGold = 500;
      st.input.startStone = 500;
      st.input.autoTrain = false;
      st.input.autoHouse = false;
      st.input.stopAtPop = 3;
      st.stopped = true;
      st.autoCancel = { house: true };
      st.playhead = 10;
      st.boardEnd = 175;
      localStorage.setItem('aoe2-plan-v5', JSON.stringify(st));
      return { ok: true };
    })()`);
    if (!fixture.ok) throw new Error('could not prepare tech fixture: ' + fixture.why);
    load = cdp.waitEvent('Page.loadEventFired', 20000);
    await cdp.send('Page.reload', { ignoreCache: true });
    await load;
    await sleep(1200);

    const info = await evaluate(`(() => {
      const rows = [...document.querySelectorAll('#planTechList .plan-tech-row')];
      return {
        card: !!document.querySelector('#planTechCard'),
        rows: rows.length,
        ids: rows.map(r => r.dataset.techId),
        names: rows.map(r => r.querySelector('b')?.textContent || ''),
        states: rows.map(r => r.querySelector('.plan-tech-state')?.textContent || ''),
        buildings: document.querySelector('#planTechBuildings')?.textContent || '',
        addText: document.querySelector('#planTechAdd')?.textContent || '',
        addDisabled: document.querySelector('#planTechAdd')?.disabled ?? null,
        listText: document.querySelector('#planTechList')?.innerText || '',
        buildFirst: document.querySelector('#planBuilds')?.firstElementChild?.className || '',
        clock: document.querySelector('#planClock')?.textContent || ''
      };
    })()`);
    console.log('tech:', JSON.stringify(info));
    if (!info.card) throw new Error('technology card did not render');
    if (info.rows !== 4) throw new Error(`expected 4 tech rows, got ${info.rows}`);
    if (info.ids.join(',') !== 'dba,collar,gm,sm') throw new Error('tech order mismatch');
    if (!info.buildings.includes('伐木场') || !info.buildings.includes('采矿场')) throw new Error('building counts missing');
    if (!info.states.some(s => /研究/.test(s))) throw new Error('no researching state at playhead 10');
    if (!info.buildFirst.includes('plan-build-addbar')) throw new Error(`building add-plan is not at top: ${info.buildFirst}`);

    const chart = await evaluate(`(() => {
      const techBars = [...document.querySelectorAll('#planBuildChart .bc-bar[data-bc-kind="tech"]')];
      const buildBars = [...document.querySelectorAll('#planBuildChart .bc-bar[data-bc-kind="build"]')];
      return {
        techBars: techBars.length,
        buildBars: buildBars.length,
        names: techBars.map(b => b.dataset.bcName),
        title: document.querySelector('#planBuildChartDetails summary h3')?.textContent || ''
      };
    })()`);
    console.log('gantt:', JSON.stringify(chart));
    if (chart.title !== '建筑科技甘特') throw new Error(`unexpected gantt title: ${chart.title}`);
    if (chart.techBars < 4) throw new Error(`expected >=4 tech bars in gantt, got ${chart.techBars}`);
    if (!chart.names.includes('双刃斧')) throw new Error('dba tech bar missing from gantt');
    await evaluate(`(() => {
      const d = document.querySelector('#planBuildChartDetails');
      if (d) d.open = true;
      const chart = document.querySelector('#planBuildChart');
      if (chart) {
        const top = chart.getBoundingClientRect().top + window.scrollY - 120;
        window.scrollTo(0, Math.max(0, top));
      }
      return true;
    })()`);
    await sleep(200);
    const chartShot = await screenshot('tech-gantt.png');

    // 移除第一项，再加入，验证选择器/按钮联动。
    await evaluate(`document.querySelector('#planTechList [data-tech-action="remove"]').click(); true`);
    await sleep(300);
    const removed = await evaluate(`(() => ({
      ids: [...document.querySelectorAll('#planTechList .plan-tech-row')].map(r => r.dataset.techId),
      addDisabled: document.querySelector('#planTechAdd')?.disabled ?? null
    }))()`);
    if (removed.ids.length !== 3) throw new Error('remove did not update tech list');
    if (removed.addDisabled) throw new Error('add button stayed disabled after remove');

    // 点击添加科技：应打开按建筑分组的科技树菜单。
    await evaluate(`document.querySelector('#planTechAdd').click(); true`);
    await sleep(200);
    const tree = await evaluate(`(() => {
      const menu = document.querySelector('#planPlusMenu.plan-tech-menu');
      if (!menu) return { open: false };
      const buttons = [...menu.querySelectorAll('[data-tech-add]')];
      return {
        open: true,
        groups: [...menu.querySelectorAll('.plan-plus-group-head')].map(x => x.textContent.trim()),
        buttons: buttons.length,
        levels: buttons.map(b => b.className),
        labels: buttons.map(b => b.textContent.replace(/\s+/g, ' ').trim()),
        dbaDisabled: menu.querySelector('[data-tech-add="dba"]')?.disabled ?? null
      };
    })()`);
    if (!tree.open) throw new Error('tech tree menu did not open');
    if (tree.buttons !== 65) throw new Error(`expected 65 manually-addable tech-tree entries (unit upgrades auto-queued), got ${tree.buttons}`);
    if (tree.groups.length !== 12) throw new Error(`expected 12 manually-addable groups (siege group only has unit upgrades), got ${tree.groups.length}`);
    const hasGroup = name => tree.groups.some(g => g.startsWith(name));
    if (!hasGroup('伐木场') || !hasGroup('磨坊') || !hasGroup('采矿场') || !hasGroup('铁匠铺') || !hasGroup('大学') || !hasGroup('城堡') || !hasGroup('兵营') || !hasGroup('靶场') || !hasGroup('马厩')) throw new Error('tech tree groups missing');
    if (!tree.levels.some(c => c.includes('level-2')) || !tree.levels.some(c => c.includes('level-3'))) throw new Error('tech tree levels missing');
    if (tree.dbaDisabled) throw new Error('removed dba should be addable from tree');
    if (tree.buttons && tree.labels.some(x => x.includes('步兵') && x.includes('100 食物 + 40 黄金'))) throw new Error('unit upgrade tech should be hidden while auto-upgrade is on');
    await evaluate(`(() => {
      const auto = document.querySelector('#planMilAutoUpgrades');
      if (!auto) throw new Error('auto upgrade toggle missing');
      auto.checked = false;
      auto.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('#planTechAdd').click();
      return true;
    })()`);
    await sleep(300);
    const manualTree = await evaluate(`(() => {
      const menu = document.querySelector('#planPlusMenu.plan-tech-menu');
      const buttons = menu ? [...menu.querySelectorAll('[data-tech-add]')] : [];
      return {
        open: !!menu,
        buttons: buttons.length,
        groupCount: menu ? menu.querySelectorAll('.plan-plus-group-head').length : 0,
        maa: !!menu?.querySelector('[data-tech-add="maa"]'),
        maaDisabled: menu?.querySelector('[data-tech-add="maa"]')?.disabled ?? null
      };
    })()`);
    if (!manualTree.open || manualTree.buttons !== 83) throw new Error('manual tech tree should expose 83 entries: ' + JSON.stringify(manualTree));
    if (manualTree.buttons === 83 && manualTree.groupCount !== 13) throw new Error('manual tech tree should expose 13 groups');
    if (!manualTree.maa || manualTree.maaDisabled) throw new Error('manual mode should allow adding unit upgrade tech');
    await evaluate(`(() => {
      const auto = document.querySelector('#planMilAutoUpgrades');
      auto.checked = true;
      auto.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await sleep(200);
    await evaluate(`(() => {
      const card = document.querySelector('#planTechCard');
      if (card) window.scrollTo(0, Math.max(0, card.getBoundingClientRect().top + window.scrollY - 100));
      return true;
    })()`);
    await sleep(150);
    const treeShot = await screenshot('tech-tree.png');

    await evaluate(`document.querySelector('#planPlusMenu [data-tech-add="dba"]').click(); true`);
    await sleep(300);
    const readded = await evaluate(`(() => ({
      ids: [...document.querySelectorAll('#planTechList .plan-tech-row')].map(r => r.dataset.techId),
      rows: document.querySelectorAll('#planTechList .plan-tech-row').length
    }))()`);
    if (readded.ids.join(',') !== 'collar,gm,sm,dba') throw new Error('re-add did not append in order');

    await evaluate(`(() => {
      const card = document.querySelector('#planTechCard');
      if (card) {
        const top = card.getBoundingClientRect().top + window.scrollY - 120;
        window.scrollTo(0, Math.max(0, top));
      }
      return true;
    })()`);
    await sleep(150);
    const shot = await screenshot('tech-plan.png');
    if (errors.length) throw new Error('browser errors: ' + errors.join(' | '));

    console.log(JSON.stringify({
      ok: true,
      rows: info.rows,
      states: info.states,
      screenshot: shot,
      treeScreenshot: treeShot,
      chartScreenshot: chartShot,
      file: FILE
    }, null, 2));
  } finally {
    cdp.close();
  }
}

main().catch(err => {
  console.error('TECH BROWSER TEST FAILED:', err.stack || err.message || err);
  process.exit(1);
});
