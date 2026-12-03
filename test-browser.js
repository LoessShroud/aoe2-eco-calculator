#!/usr/bin/env node
/*
 * Browser smoke test for the single-file AoE2 calculator.
 *
 * Uses the Chrome DevTools Protocol (CDP), so it does NOT launch Chrome itself:
 * start Chrome outside DSH first (or start it once with full access), e.g.
 *
 *   chrome.exe --headless=new --remote-debugging-port=9222 ^
 *     --remote-allow-origins=* --user-data-dir=%TEMP%\aoe2-cdp-9222 about:blank
 *
 * Then run:  node test-browser.js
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
  let version;
  try {
    version = await (await cdpFetch('/json/version')).json();
  } catch (err) {
    console.error('Chrome CDP is not reachable on ' + CDP_BASE);
    console.error('Start Chrome outside DSH with --remote-debugging-port=' + CDP_PORT + ' first.');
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
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true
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

    const load = cdp.waitEvent('Page.loadEventFired', 20000);
    await cdp.send('Page.navigate', { url: pathToFileURL(FILE).href });
    await load;

    // Each test starts from the default plan. This browser profile is meant to
    // be disposable (--user-data-dir=.chrome-cdp in the README command).
    const reload = cdp.waitEvent('Page.loadEventFired', 20000);
    await evaluate(`localStorage.removeItem('aoe2-plan-v5'); true`);
    await cdp.send('Page.reload', { ignoreCache: true });
    await reload;
    await sleep(1200); // let init/renderAll settle

    // 前置校验要求 2 个黑暗建筑；默认计划没有，给冒烟测试注入一个最小夹具。
    const fixture = await evaluate(`(() => {
      const raw = localStorage.getItem('aoe2-plan-v5');
      if (!raw) return { ok: false, why: 'no saved state' };
      const st = JSON.parse(raw);
      const base = (st.input.builds || []).find(b => b.id === 'lumber1') || {};
      const mk = (id, name) => ({
        ...base, id, name, cost: {}, time: 1, age: 'dark',
        enabled: true, visible: true, auto: false, start: 30, from: 'meat',
        count: 1, qty: 1, returnTarget: 'source', kind: 'economic', requires: []
      });
      st.input.builds = (st.input.builds || []).filter(b => b.id !== 'lumber1' && b.id !== 'mill1');
      st.input.builds.push(mk('lumber1', '伐木场'), mk('mill1', '磨坊'));
      st.input.startWood = 1000;
      st.input.ageMode = 'actual';
      st.playhead = 0;
      localStorage.setItem('aoe2-plan-v5', JSON.stringify(st));
      return { ok: true };
    })()`);
    if (!fixture.ok) throw new Error('could not prepare browser fixture: ' + fixture.why);
    const fixtureReload = cdp.waitEvent('Page.loadEventFired', 20000);
    await cdp.send('Page.reload', { ignoreCache: true });
    await fixtureReload;
    await sleep(1200);

    const initial = await evaluate(`(() => {
      const marker = document.querySelector('.plan-age-marker');
      return {
        planPage: !!document.querySelector('.plan-page'),
        board: !!document.querySelector('#planBoard'),
        curve: !!document.querySelector('#planCurveSvg'),
        markerCount: document.querySelectorAll('.plan-age-marker').length,
        markerTime: marker ? Number(marker.dataset.ageEarliest) : null,
        markerDisplay: marker ? getComputedStyle(marker).display : null,
        boardHeight: document.querySelector('#planBoard')?.offsetHeight || 0,
        saved: !!localStorage.getItem('aoe2-plan-v5'),
        curveMarkerDisplay: (() => {
          const g = document.querySelector('.plan-age-curve-marker');
          return g ? getComputedStyle(g).display : null;
        })(),
        clock: document.querySelector('#planClock')?.textContent || null
      };
    })()`);
    console.log('initial:', JSON.stringify(initial));

    if (!initial.board || !initial.curve) throw new Error('calculator page did not render board/curve');
    if (!initial.markerCount) throw new Error('no .plan-age-marker rendered (ageEarliest is null?)');
    if (initial.markerTime != null && initial.markerTime > 60 && initial.markerDisplay !== 'none') {
      throw new Error('far-future age marker is visible at playhead 0');
    }
    if (initial.markerTime != null && initial.boardHeight >= initial.markerTime * 2.4) {
      throw new Error(`board still reserves blank space for far-future marker: ${initial.boardHeight}px`);
    }

    // 第二个夹具：起始食物 1000，2 个黑暗建筑 5 秒完成，
    // 候选落在播放头前方 1 分钟内，用来验证“可点”路径。
    await evaluate(`(() => {
      const st = JSON.parse(localStorage.getItem('aoe2-plan-v5'));
      st.input.startFood = 1000;
      st.input.startWood = 500;
      st.input.manualBirths = [{ time: 300, inherit: true }];
      st.input.stopAtPop = 3;
      st.stopped = true;
      st.playhead = 0;
      st.boardEnd = 175;
      localStorage.setItem('aoe2-plan-v5', JSON.stringify(st));
      return true;
    })()`);
    const nearReload = cdp.waitEvent('Page.loadEventFired', 20000);
    await cdp.send('Page.reload', { ignoreCache: true });
    await nearReload;
    await sleep(1200);

    const near = await evaluate(`(() => {
      const marker = document.querySelector('.plan-age-marker');
      return {
        clock: document.querySelector('#planClock')?.textContent || null,
        markerDisplay: marker ? getComputedStyle(marker).display : null,
        markerTime: marker ? Number(marker.dataset.ageEarliest) : null,
        boardHeight: document.querySelector('#planBoard')?.offsetHeight || 0,
        curveMarkerDisplay: (() => {
          const g = document.querySelector('.plan-age-curve-marker');
          return g ? getComputedStyle(g).display : null;
        })()
      };
    })()`);
    console.log('near:', JSON.stringify(near));

    if (!near.markerDisplay || near.markerDisplay === 'none') {
      throw new Error(`age marker stayed hidden at playhead 0 (marker ${near.markerTime})`);
    }

    await evaluate(`(() => {
      const marker = document.querySelector('.plan-age-marker');
      if (marker) {
        const top = marker.getBoundingClientRect().top + window.scrollY - 260;
        window.scrollTo(0, Math.max(0, top));
      }
      return true;
    })()`);
    await sleep(150);
    const visibleShot = await screenshot('age-marker-visible.png');

    await evaluate(`(() => {
      const marker = document.querySelector('.plan-age-marker');
      if (!marker) throw new Error('marker disappeared before click');
      marker.click();
      return true;
    })()`);
    await sleep(200);

    const ageMenu = await evaluate(`(() => {
      const menu = document.querySelector('#planPlusMenu');
      const btn = menu && menu.querySelector('[data-choice="age"]');
      return {
        open: !!menu,
        age: btn ? { disabled: btn.disabled, text: btn.innerText } : null,
        hasResource: !!menu && !!menu.querySelector('[data-sub="food"]'),
        hasTcTech: !!menu && !!menu.querySelector('[data-sub="tctech"]')
      };
    })()`);
    console.log('age menu:', JSON.stringify(ageMenu));
    if (!ageMenu.open) throw new Error('plus menu did not open from age marker');
    if (!ageMenu.hasResource || !ageMenu.hasTcTech) throw new Error('plus menu groups missing');
    if (!ageMenu.age || ageMenu.age.disabled) throw new Error('age option missing or disabled in plus menu');

    await evaluate(`document.querySelector('#planPlusMenu [data-choice="age"]').click(); true`);
    await sleep(500);

    const scheduled = await evaluate(`(() => {
      const start = document.querySelector('.plan-row.age-start');
      const end = document.querySelector('.plan-row.age-end');
      return {
        markerCount: document.querySelectorAll('.plan-age-marker').length,
        band: !!document.querySelector('.plan-age-band'),
        startRow: !!start,
        endRow: !!end,
        startHint: document.querySelector('.plan-age-time')?.textContent || null,
        startText: start?.innerText || null,
        endText: end?.innerText || null,
        clock: document.querySelector('#planClock')?.textContent || null
      };
    })()`);
    await evaluate(`(() => {
      const row = document.querySelector('.plan-row.age-start');
      if (row) {
        const top = row.getBoundingClientRect().top + window.scrollY - 260;
        window.scrollTo(0, Math.max(0, top));
      }
      return true;
    })()`);
    await sleep(150);
    const scheduledShot = await screenshot('age-scheduled.png');
    console.log('scheduled:', JSON.stringify(scheduled));

    if (!scheduled.band) throw new Error('age band was not rendered after clicking marker');
    if (!scheduled.startRow) throw new Error('age-start row was not rendered');
    if (!scheduled.endRow) throw new Error('age-end row was not rendered');

    // 最后一个村民槽之后仍要保留一个“+”，并且该村民可以改成升时代/科技。
    const lastVillagerState = await evaluate(`(() => {
      const st = JSON.parse(localStorage.getItem('aoe2-plan-v5'));
      st.input.manualBirths = Array.from({ length: 22 }, (_, i) => ({ time: (i + 1) * 25, inherit: true }));
      st.input.moves = [];
      st.input.stopAtPop = 3;
      st.input.stopTrainingAt = null;
      st.input.trainingHoldUntil = 0;
      st.input.ageMode = 'assume';
      st.input.ages = { feudal: null, castle: null, imperial: null };
      st.input.startFood = 10000;
      st.input.startWood = 10000;
      st.input.houseCap = 200;
      st.input.tcTechPlan = [];
      st.input.militaryPlan = [];
      st.stopped = false;
      st.playhead = 0;
      st.boardEnd = 550;
      localStorage.setItem('aoe2-plan-v5', JSON.stringify(st));
      return { ok: true, manual: st.input.manualBirths.length };
    })()`);
    if (!lastVillagerState.ok) throw new Error('could not prepare last-villager fixture');
    const lastVillagerReload = cdp.waitEvent('Page.loadEventFired', 20000);
    await cdp.send('Page.reload', { ignoreCache: true });
    await lastVillagerReload;
    await sleep(1200);

    const tail = await evaluate(`(() => {
      const plus = document.querySelector('.plan-plus[data-add-time="575"]');
      return {
        plus: !!plus,
        plusPop: plus ? Number((plus.closest('.plan-row')?.querySelector('.plan-pop')?.textContent || '').trim()) : null,
        birthCount: document.querySelectorAll('.plan-sq[data-birth-ordinal]').length,
        lastBirth: document.querySelector('.plan-sq[data-birth-ordinal="22"]')?.closest('.plan-row')?.innerText || null
      };
    })()`);
    console.log('last villager tail:', JSON.stringify(tail));
    if (!tail.plus) throw new Error('missing + row after the last villager');
    if (tail.plusPop !== 26) throw new Error(`+ row should show next villager pop 26, got ${tail.plusPop}`);
    if (tail.birthCount < 22) throw new Error('last-villager fixture did not render 22 births');

    await evaluate(`document.querySelector('.plan-plus[data-add-time="575"]').click(); true`);
    await sleep(200);
    const tailMenu = await evaluate(`(() => {
      const menu = document.querySelector('#planPlusMenu');
      return { open: !!menu, text: menu ? menu.innerText : null };
    })()`);
    console.log('last villager menu:', JSON.stringify(tailMenu));
    if (!tailMenu.open) throw new Error('plus menu did not open after the last villager');

    // 再载入同一夹具，验证“把最后一个村民改成下一步”的入口。
    await evaluate(`localStorage.getItem('aoe2-plan-v5') && (() => {
      const st = JSON.parse(localStorage.getItem('aoe2-plan-v5'));
      st.input.manualBirths = Array.from({ length: 22 }, (_, i) => ({ time: (i + 1) * 25, inherit: true }));
      st.playhead = 0;
      st.boardEnd = 550;
      st.stopped = false;
      localStorage.setItem('aoe2-plan-v5', JSON.stringify(st));
    })(); true`);
    const convertReload = cdp.waitEvent('Page.loadEventFired', 20000);
    await cdp.send('Page.reload', { ignoreCache: true });
    await convertReload;
    await sleep(1200);

    await evaluate(`document.querySelector('.plan-sq[data-birth-ordinal="22"]').click(); true`);
    await sleep(150);
    const archiveMenu = await evaluate(`(() => {
      const menu = document.querySelector('#planPlusMenu');
      const btn = menu && menu.querySelector('[data-choice="convert"]');
      return { open: !!menu, convert: !!btn, text: btn ? btn.innerText : null };
    })()`);
    console.log('last villager archive:', JSON.stringify(archiveMenu));
    if (!archiveMenu.convert) throw new Error('missing convert action on the last villager');
    await evaluate(`document.querySelector('#planPlusMenu [data-choice="convert"]').click(); true`);
    await sleep(300);
    const converted = await evaluate(`(() => {
      const plus = document.querySelector('.plan-plus[data-add-time="550"]');
      const menu = document.querySelector('#planPlusMenu');
      return {
        plus: !!plus,
        menu: !!menu,
        choice: !!(menu && menu.querySelector('[data-choice="age"]')),
        text: menu ? menu.innerText : null
      };
    })()`);
    console.log('converted last villager:', JSON.stringify(converted));
    if (!converted.plus) throw new Error('converted last villager did not expose a + at its slot');
    if (!converted.menu || !converted.choice) throw new Error('convert did not open the TC next-step menu');

    if (errors.length) throw new Error('browser errors: ' + errors.join(' | '));

    console.log(JSON.stringify({
      ok: true,
      markerTime: initial.markerTime,
      nearPlayhead: near.clock,
      screenshots: [visibleShot, scheduledShot],
      file: FILE
    }, null, 2));
  } finally {
    cdp.close();
  }
}

main().catch(err => {
  console.error('BROWSER TEST FAILED:', err.stack || err.message || err);
  process.exit(1);
});
