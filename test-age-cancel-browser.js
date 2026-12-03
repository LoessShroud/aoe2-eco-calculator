#!/usr/bin/env node
/*
 * 升时代取消浏览器冒烟测试。
 *
 * Uses the Chrome DevTools Protocol (CDP), so it does NOT launch Chrome itself:
 * start Chrome outside DSH first (or start it once with full access), e.g.
 *
 *   chrome.exe --headless=new --remote-debugging-port=9222 ^
 *     --remote-allow-origins=* --user-data-dir=.chrome-cdp about:blank
 *
 * Then run:  node test-age-cancel-browser.js
 *
 * No npm dependencies: Node 24 already has global fetch + WebSocket.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const CDP_PORT = Number(process.env.CDP_PORT || 9222);
const CDP_BASE = `http://127.0.0.1:${CDP_PORT}`;
const FILE = path.resolve(__dirname, 'AoE2-经济调配计算器.html');
const OUT_DIR = path.resolve(__dirname, 'test-output');

if (!fs.existsSync(FILE)) {
  console.error(`Missing ${FILE}`);
  process.exit(2);
}
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function cdpFetch(pathname, options = {}) {
  const res = await fetch(CDP_BASE + pathname, options);
  if (!res.ok) throw new Error(`CDP HTTP ${res.status}: ${pathname}`);
  return res;
}

async function createTarget() {
  // /json/new requires PUT on modern Chrome. about:blank avoids loading the
  // calculator before Runtime/Page domains are enabled.
  const res = await cdpFetch('/json/new?about:blank', { method: 'PUT' });
  return res.json();
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const pending = new Map();
    const eventWaiters = new Map();
    let nextId = 1;
    const events = [];

    const api = {
      ws,
      events,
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
        events.push(msg);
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
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    let load = cdp.waitEvent('Page.loadEventFired', 20000);
    await cdp.send('Page.navigate', { url: pathToFileURL(FILE).href });
    await load;
    load = cdp.waitEvent('Page.loadEventFired', 20000);
    await evaluate(`localStorage.removeItem('aoe2-plan-v5'); true`);
    await cdp.send('Page.reload', { ignoreCache: true });
    await load;
    await sleep(900);

    const fixture = await evaluate(`(() => {
      const st = JSON.parse(localStorage.getItem('aoe2-plan-v5'));
      const base = (st.input.builds || []).find(b => b.id === 'lumber1') || {};
      const mk = (id, name) => ({ ...base, id, name, cost: {}, time: 1, age: 'dark',
        enabled: true, visible: true, auto: false, trigger: 'time', start: 30,
        from: 'meat', count: 1, qty: 1, returnTarget: 'source', kind: 'economic', requires: [] });
      st.input.builds = (st.input.builds || []).filter(b => b.id !== 'lumber1' && b.id !== 'mill1');
      st.input.builds.push(mk('lumber1', '伐木场'), mk('mill1', '磨坊'));
      st.input.startFood = 1000;
      st.input.startWood = 1000;
      st.input.autoTrain = false;
      st.input.autoHouse = false;
      st.input.ageMode = 'actual';
      st.input.ages = { feudal: 100, castle: null, imperial: null };
      st.input.startVillagers = 3;
      st.input.stopAtPop = 3;
      st.input.manualBirths = [{ time: 10000, inherit: true }];
      st.input.militaryPlan = [];
      st.stopped = true;
      st.input.techPlan = [];
      st.input.tcTechPlan = [];
      st.playhead = 100;
      st.boardEnd = 180;
      localStorage.setItem('aoe2-plan-v5', JSON.stringify(st));
      return { ok: true };
    })()`);
    load = cdp.waitEvent('Page.loadEventFired', 20000);
    await cdp.send('Page.reload', { ignoreCache: true });
    await load;
    await sleep(1000);

    const stored = await evaluate(`(() => { const st = JSON.parse(localStorage.getItem('aoe2-plan-v5') || '{}'); return {
      startVillagers: st.input?.startVillagers, stopAtPop: st.input?.stopAtPop,
      manual: st.input?.manualBirths?.length, ages: st.input?.ages, playhead: st.playhead,
      builds: (st.input?.builds||[]).map(b=>({id:b.id,start:b.start,time:b.time,done:b.done}))
    }; })()`);
    console.log('stored:', JSON.stringify(stored));
    const started = await evaluate(`(() => ({
      band: !!document.querySelector('.plan-age-band'),
      startRow: !!document.querySelector('.plan-row.age-start'),
      task: !!document.querySelector('.plan-age-time'),
      startTime: document.querySelector('.plan-age-time')?.dataset.ageEdit || null,
      clock: document.querySelector('#planClock')?.textContent || null,
      summary: document.querySelector('#planSummary')?.innerText || ''
    }))()`);
    console.log('started:', JSON.stringify(started));
    if (!started.band || !started.startRow || !started.task) throw new Error('active age-up band/start row missing');
    if (started.startTime !== '35') throw new Error(`expected age start 31, got ${started.startTime}`);
    if (!started.clock.includes('1:40')) throw new Error(`expected playhead 1:40, got ${started.clock}`);

    await evaluate(`document.querySelector('.plan-age-time').click(); true`);
    await sleep(250);
    const menu = await evaluate(`(() => {
      const m = document.querySelector('#planPlusMenu');
      const btn = m && m.querySelector('[data-age-cancel]');
      return { open: !!m, cancel: !!btn, text: btn ? btn.innerText : null, all: m ? m.innerText : null };
    })()`);
    console.log('menu:', JSON.stringify(menu));
    if (!menu.open || !menu.cancel) throw new Error('started age-up did not offer cancel');
    if (!menu.text.includes('回到开始时刻')) throw new Error('cancel label does not mention returning to start');

    await evaluate(`document.querySelector('#planPlusMenu [data-age-cancel]').click(); true`);
    await sleep(700);
    const cancelled = await evaluate(`(() => { const st = JSON.parse(localStorage.getItem('aoe2-plan-v5')); return {
      band: document.querySelectorAll('.plan-age-band').length,
      startRow: document.querySelectorAll('.plan-row.age-start').length,
      task: document.querySelectorAll('.plan-age-time').length,
      ages: st.input.ages,
      mode: st.input.ageMode,
      clock: document.querySelector('#planClock')?.textContent || null,
      summary: document.querySelector('#planSummary')?.innerText || ''
    }; })()`);
    console.log('cancelled:', JSON.stringify(cancelled));
    if (cancelled.band !== 0) throw new Error('age band remains after cancel');
    if (cancelled.startRow !== 0) throw new Error('age start row remains after cancel');
    if (cancelled.ages.feudal != null) throw new Error('feudal target remains after cancel');
    if (cancelled.mode !== 'assume') throw new Error(`expected ageMode assume after cancel, got ${cancelled.mode}`);
    if (!cancelled.clock.includes('0:35')) throw new Error(`expected playhead returned to 0:35, got ${cancelled.clock}`);

    await evaluate(`document.querySelector('#planBoard')?.scrollIntoView({block:'center'}); true`);
    await sleep(200);
    const shot = await screenshot('age-cancelled.png');
    if (errors.length) throw new Error('browser errors: ' + errors.join(' | '));
    console.log(JSON.stringify({ ok: true, screenshot: shot, file: FILE }, null, 2));
  } finally {
    try { cdp.close(); } catch (_) {}
  }
}

main().catch(err => { console.error('BROWSER TEST FAILED:', err.stack || err); process.exit(1); });
