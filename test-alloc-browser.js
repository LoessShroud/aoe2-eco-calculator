#!/usr/bin/env node
'use strict';

/*
 * 村民调配弹窗浏览器冒烟测试：拖动村民到建筑池并保存。
 * 前置：外部 Chrome 以 --remote-debugging-port=9222 启动；
 * 运行：node test-alloc-browser.js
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
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    let load = cdp.waitEvent('Page.loadEventFired', 20000);
    await cdp.send('Page.navigate', { url: pathToFileURL(FILE).href });
    await load;
    load = cdp.waitEvent('Page.loadEventFired', 20000);
    await evaluate(`localStorage.removeItem('aoe2-plan-v5'); true`);
    await cdp.send('Page.reload', { ignoreCache: true });
    await load;
    await sleep(800);
    await evaluate(`(() => { const st=JSON.parse(localStorage.getItem('aoe2-plan-v5')); st.input.autoHouse=false; st.input.autoTrain=false; st.autoCancel={house:true}; st.input.stopAtPop=3; localStorage.setItem('aoe2-plan-v5', JSON.stringify(st)); return true; })()`);
    load = cdp.waitEvent('Page.loadEventFired', 20000);
    await cdp.send('Page.reload', { ignoreCache: true });
    await load;
    await sleep(900);

    await evaluate(`document.querySelector('#planInsert').click(); true`);
    await sleep(300);
    const opened = await evaluate(`(() => ({ overlay: !document.querySelector('#planAllocOverlay').hidden, fromCount: document.querySelectorAll('[data-alloc-from]').length, snap: document.querySelector('#planAllocSnapshot').innerText || '' }))()`);
    console.log('opened:', JSON.stringify({overlay:opened.overlay, fromCount:opened.fromCount, snap:opened.snap.slice(0,100)}));
    if (!opened.overlay) throw new Error('allocation modal did not open');
    if (opened.fromCount < 1) throw new Error('no villagers visible in allocation snapshot');
    await evaluate(`document.querySelector('[data-alloc-from="meat"]').click(); true`);
    await evaluate(`document.querySelector('.alloc-snap-col[data-alloc-to="build"]').click(); true`);
    await sleep(250);
    const draft = await evaluate(`(() => ({
      rows: document.querySelectorAll('#planAllocRows .plan-alloc-row').length,
      text: document.querySelector('#planAllocRows').innerText || '',
      buildIcons: document.querySelectorAll('[data-alloc-from="build"]').length
    }))()`);
    console.log('draft:', JSON.stringify(draft));
    if (draft.rows !== 1) throw new Error(`expected 1 allocation row, got ${draft.rows}: ${draft.text}`);
    if (!/建筑池/.test(draft.text)) throw new Error('allocation rows do not target build pool');
    if (draft.buildIcons < 1) throw new Error('build pool idle icon missing');

    await evaluate(`document.querySelector('[data-alloc-from="build"]').click(); true`);
    await sleep(300);
    await evaluate(`document.querySelector('[data-idle-tab="military"]')?.click(); true`);
    await sleep(200);
    const hasBarracks = await evaluate(`!!document.querySelector('[data-idle-build="barracks"]')`);
    if (!hasBarracks) throw new Error('barracks not offered in idle build menu');
    await evaluate(`document.querySelector('[data-idle-build="barracks"]').click(); true`);
    await sleep(900);
    const built = await evaluate(`(() => ({
      overlayHidden: document.querySelector('#planAllocOverlay').hidden,
      builds: document.querySelector('#planBuilds').innerText || '',
      moveTags: document.querySelectorAll('[data-alloc-tag]').length,
      bodyText: document.body.innerText
    }))()`);
    console.log('built:', JSON.stringify({overlayHidden: built.overlayHidden, builds: built.builds.slice(0,300), moveTags: built.moveTags}));
    if (!built.overlayHidden) throw new Error('allocation modal stayed open after choosing build');
    if (!built.builds.includes('兵营')) throw new Error('barracks plan not created');
    if (built.builds.includes('等待目标池村民')) throw new Error('barracks still waiting for target pool workers');
    if (!built.builds.includes('建造') && !built.builds.includes('开工') && !built.builds.includes('完成')) throw new Error('barracks has no active/completed status');
    if (built.moveTags < 1) throw new Error('allocation move was not saved');

    await evaluate(`document.querySelector('.plan-plus')?.click(); true`);
    await sleep(250);
    const birthDest = await evaluate(`(() => ({
      open: !!document.querySelector('#planPlusMenu'),
      build: document.querySelector('#planPlusMenu [data-choice="build"]')?.textContent || ''
    }))()`);
    console.log('birthDest:', JSON.stringify(birthDest));
    if (!birthDest.open) throw new Error('plus menu did not open');
    if (!birthDest.build.includes('建筑池')) throw new Error('TC birth destination missing build pool option');

    await evaluate(`document.querySelector('#planBuilds')?.scrollIntoView({block:'center'}); true`);
    await sleep(200);
    const shot = await screenshot('alloc-build.png');
    if (errors.length) throw new Error('browser errors: ' + errors.join(' | '));
    console.log(JSON.stringify({ ok: true, screenshot: shot, file: FILE }, null, 2));
  } finally {
    try { cdp.close(); } catch (_) {}
  }
}

main().catch(err => { console.error('BROWSER TEST FAILED:', err.stack || err); process.exit(1); });
