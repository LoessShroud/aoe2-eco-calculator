#!/usr/bin/env node
'use strict';

/*
 * TC 科技（织布机/独轮手推车/...）浏览器冒烟测试。
 * 前置：外部 Chrome 以 --remote-debugging-port=9222 启动。
 * 运行：node test-tctech-browser.js
 */

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const CDP_BASE = `http://127.0.0.1:${Number(process.env.CDP_PORT || 9222)}`;
const FILE = path.resolve(__dirname, 'AoE2-经济调配计算器.html');
const OUT_DIR = path.resolve(__dirname, 'test-output');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

if (!fs.existsSync(FILE)) {
  console.error(`Missing ${FILE}`);
  process.exit(2);
}
fs.mkdirSync(OUT_DIR, { recursive: true });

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
  let version;
  try {
    version = await (await cdpFetch('/json/version')).json();
  } catch (err) {
    console.error('Chrome CDP is not reachable on ' + CDP_BASE);
    console.error('Start Chrome outside DSH with --remote-debugging-port=' + (process.env.CDP_PORT || 9222) + ' first.');
    console.error(String(err.message || err));
    process.exit(2);
  }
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
      st.input.startFood = 1000;
      st.input.startWood = 1000;
      st.input.startGold = 500;
      st.input.startStone = 500;
      st.input.autoTrain = false;
      st.input.autoHouse = false;
      st.input.stopped = false;
      st.input.manualBirths = [];
      st.input.ages = { feudal: null, castle: null, imperial: null };
      st.input.ageMode = 'assume';
      st.input.tcTechPlan = [];
      st.input.techPlan = [{ id: 'dba', trigger: 'age', start: 0, triggerAge: 'feudal' }];
      st.stopped = false;
      st.playhead = 0;
      st.boardEnd = 175;
      localStorage.setItem('aoe2-plan-v5', JSON.stringify(st));
      return { ok: true };
    })()`);
    if (!fixture.ok) throw new Error('could not prepare TC tech fixture: ' + fixture.why);
    load = cdp.waitEvent('Page.loadEventFired', 20000);
    await cdp.send('Page.reload', { ignoreCache: true });
    await load;
    await sleep(1200);

    const setup = await evaluate(`(() => {
      const plus = [...document.querySelectorAll('#planBoard .plan-plus')];
      const last = plus.sort((a, b) => Number(a.dataset.addTime) - Number(b.dataset.addTime)).pop();
      return {
        plusCount: plus.length,
        lastTime: last ? Number(last.dataset.addTime) : null,
        clock: document.querySelector('#planClock')?.textContent || ''
      };
    })()`);
    console.log('setup:', JSON.stringify(setup));
    if (!setup.lastTime) throw new Error('no plus row found');

    // 打开最后一次“＋”菜单，确认 TC 科技组。
    await evaluate(`(() => {
      const plus = [...document.querySelectorAll('#planBoard .plan-plus')]
        .sort((a, b) => Number(a.dataset.addTime) - Number(b.dataset.addTime)).pop();
      plus.click();
      return true;
    })()`);
    await sleep(200);
    await evaluate(`(() => {
      const sub = document.querySelector('#planPlusMenu [data-sub="tctech"]');
      if (!sub) throw new Error('TC tech submenu trigger missing');
      sub.click();
      return true;
    })()`);
    await sleep(100);
    const menu = await evaluate(`(() => {
      const m = document.querySelector('#planPlusMenu');
      return {
        open: !!m,
        text: m ? m.innerText : '',
        techCount: m ? m.querySelectorAll('[data-choice="tcTech"]').length : 0,
        loom: m ? (() => { const b = m.querySelector('[data-tech="loom"]'); return b ? { disabled: b.disabled, text: b.innerText } : null; })() : null,
        wheel: m ? (() => { const b = m.querySelector('[data-tech="wheelbarrow"]'); return b ? { disabled: b.disabled, text: b.innerText } : null; })() : null,
        hand: m ? (() => { const b = m.querySelector('[data-tech="handCart"]'); return b ? { disabled: b.disabled, text: b.innerText } : null; })() : null,
        patrol: m ? (() => { const b = m.querySelector('[data-tech="townPatrol"]'); return b ? { disabled: b.disabled, text: b.innerText } : null; })() : null
      };
    })()`);
    console.log('menu:', JSON.stringify(menu));
    if (!menu.open) throw new Error('plus menu did not open');
    if (!menu.techCount) throw new Error('TC tech group missing from plus menu');
    if (!menu.loom || menu.loom.disabled) throw new Error('loom should be available in dark age');
    if (!menu.wheel || !menu.wheel.disabled) throw new Error('wheelbarrow should be disabled before feudal');
    if (!menu.hand || !menu.hand.disabled || !/独轮手推车/.test(menu.hand.text)) throw new Error('hand cart should show wheelbarrow prerequisite');
    if (!menu.patrol || !menu.patrol.disabled || !/城镇瞭望/.test(menu.patrol.text)) throw new Error('town patrol should show town watch prerequisite');

    await evaluate(`(() => {
      const card = document.querySelector('#planBoard');
      if (card) {
        const top = card.getBoundingClientRect().top + window.scrollY - 80;
        window.scrollTo(0, Math.max(0, top));
      }
      return true;
    })()`);
    await sleep(150);
    const menuShot = await screenshot('tctech-menu.png');

    await evaluate(`document.querySelector('#planPlusMenu [data-tech="loom"]').click(); true`);
    await sleep(500);
    const scheduled = await evaluate(`(() => ({
      band: document.querySelectorAll('#planBoard .plan-tctech-band').length,
      startRows: document.querySelectorAll('#planBoard .plan-row.tc-tech-start').length,
      endRows: document.querySelectorAll('#planBoard .plan-row.tc-tech-end').length,
      timeHints: document.querySelectorAll('#planBoard .plan-tctech-time').length,
      summary: document.querySelector('#planSummary')?.innerText || '',
      boardHeight: document.querySelector('#planBoard')?.getBoundingClientRect().height || 0
    }))()`);
    console.log('scheduled:', JSON.stringify(scheduled));
    if (scheduled.band !== 1) throw new Error('TC tech band missing');
    if (!scheduled.startRows || !scheduled.endRows) throw new Error('TC tech start/end rows missing');

    // 时间列 🏛 打开菜单，应显示研究中不可取消。
    const opened = await evaluate(`(() => {
      const btn = document.querySelector('#planBoard .plan-tctech-time[data-tctech-edit]');
      if (!btn) return { ok: false, why: 'no time hint' };
      btn.click();
      return { ok: true, id: btn.dataset.tctechId };
    })()`);
    await sleep(200);
    const techMenu = await evaluate(`(() => {
      const m = document.querySelector('#planPlusMenu');
      return { open: !!m, text: m ? m.innerText : '' };
    })()`);
    console.log('techMenu:', JSON.stringify({ opened, techMenu }));
    if (!opened.ok) throw new Error('TC tech time hint not clickable');
    if (!techMenu.open) throw new Error('TC tech menu did not open');
    if (!/研究/.test(techMenu.text)) throw new Error('TC tech menu does not show research state');

    // 在开始行的 y 坐标上点交互图，播放头到 2:55，摘要应显示 TC 科技状态。
    await evaluate(`(() => {
      const row = document.querySelector('#planBoard .plan-row.tc-tech-start');
      const board = document.querySelector('#planBoard');
      if (!row || !board) return false;
      const r = row.getBoundingClientRect();
      board.dispatchEvent(new MouseEvent('click', {
        bubbles: true, clientX: r.left + 40, clientY: r.top + r.height / 2
      }));
      return true;
    })()`);
    await sleep(250);
    const summary = await evaluate(`document.querySelector('#planSummary')?.innerText || ''`);
    console.log('summary:', JSON.stringify(summary));
    if (!/研究|TC 科技/.test(summary)) throw new Error('summary does not show TC tech state');

    await evaluate(`(() => {
      const row = document.querySelector('#planBoard .plan-row.tc-tech-start');
      if (row) {
        const top = row.getBoundingClientRect().top + window.scrollY - 220;
        window.scrollTo(0, Math.max(0, top));
      }
      return true;
    })()`);
    await sleep(150);
    const scheduledShot = await screenshot('tctech-scheduled.png');

    // 触发下拉：建筑与科技都要有 指定时刻/到达时代/点下升级。
    const triggerUI = await evaluate(`(() => {
      const buildSel = document.querySelector('.plan-build-row [data-build-field="trigger"]');
      const techSel = document.querySelector('.plan-tech-row [data-tech-field="trigger"]');
      return {
        bopts: buildSel ? [...buildSel.options].map(o => o.textContent) : [],
        topts: techSel ? [...techSel.options].map(o => o.textContent) : []
      };
    })()`);
    await evaluate(`(() => {
      const sel = document.querySelector('.plan-build-row [data-build-field="trigger"]');
      if (sel) { sel.value = 'ageup'; sel.dispatchEvent(new Event('change', { bubbles: true })); }
      return true;
    })()`);
    await sleep(250);
    await evaluate(`(() => {
      const sel = document.querySelector('.plan-tech-row [data-tech-field="trigger"]');
      if (sel) { sel.value = 'time'; sel.dispatchEvent(new Event('change', { bubbles: true })); }
      return true;
    })()`);
    await sleep(300);
    const triggerAfter = await evaluate(`(() => {
      const bAge = document.querySelector('.plan-build-row [data-build-field="triggerAge"]');
      const tTime = document.querySelector('.plan-tech-row input[data-tech-field="start"]');
      const bTrigger = document.querySelector('.plan-build-row [data-build-field="trigger"]');
      const tTrigger = document.querySelector('.plan-tech-row [data-tech-field="trigger"]');
      return {
        bAge: bAge ? bAge.options.length : 0,
        tTime: !!tTime,
        bValue: bTrigger ? bTrigger.value : null,
        tValue: tTrigger ? tTrigger.value : null
      };
    })()`);
    console.log('triggerUI:', JSON.stringify({ triggerUI, triggerAfter }));
    if (!['指定时刻','到达时代','点下升级'].every(x => triggerUI.bopts.includes(x))) {
      throw new Error('building trigger options missing');
    }
    if (triggerUI.topts.includes('自动')) {
      throw new Error('tech trigger should not include auto');
    }
    if (!['指定时刻','到达时代','点下升级'].every(x => triggerUI.topts.includes(x))) {
      throw new Error('tech trigger options missing');
    }
    if (!triggerAfter.bAge || !triggerAfter.tTime) throw new Error('trigger fields did not render');

    // 移除/重加科技计划：确保对象数组的操作不是按 id 字符串 indexOf。
    await evaluate(`(() => {
      const btn = document.querySelector('.plan-tech-row [data-tech-action="remove"]');
      if (btn) btn.click();
      return true;
    })()`);
    await sleep(250);
    const afterRemove = await evaluate(`document.querySelectorAll('.plan-tech-row').length`);
    await evaluate(`document.querySelector('#planTechAdd').click(); true`);
    await sleep(200);
    await evaluate(`(() => {
      const btn = document.querySelector('#planPlusMenu [data-tech-add="dba"]');
      if (btn) btn.click();
      return true;
    })()`);
    await sleep(250);
    const afterReadd = await evaluate(`document.querySelectorAll('.plan-tech-row').length`);
    console.log('techActions:', JSON.stringify({ afterRemove, afterReadd }));
    if (afterRemove !== 0 || afterReadd !== 1) throw new Error('tech remove/re-add failed');

    if (errors.length) throw new Error('browser errors: ' + errors.join(' | '));

    console.log(JSON.stringify({
      ok: true,
      plusTime: setup.lastTime,
      menuTechCount: menu.techCount,
      band: scheduled.band,
      startRows: scheduled.startRows,
      endRows: scheduled.endRows,
      screenshots: [menuShot, scheduledShot],
      file: FILE
    }, null, 2));
  } finally {
    cdp.close();
  }
}

main().catch(err => {
  console.error('TCTECH BROWSER TEST FAILED:', err.stack || err.message || err);
  process.exit(1);
});
