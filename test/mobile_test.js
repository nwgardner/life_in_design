// Phone-sized checks in a real browser, against the real server and the stand-in Supabase and Claude:
// - returning to an Exploration area opens at the lens in progress, with earlier history folded away;
// - the reply box stays visible when the keyboard opens (the iPhone app shrinks the view, simulated here);
// - a skipped lens can be taken up again.
// Screenshots land in test/shots/.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright');
const { freshDb } = require('./pg_stub');
const { supabaseStub, claudeStub } = require('./stubs');
const { createApp } = require('../server/app');
const { createSupabase } = require('../server/supabase');
const { createClaude } = require('../server/claude');

const ok = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('  ✓', m); };
const listen = (h) => new Promise((r) => { const s = http.createServer(h).listen(0, '127.0.0.1', () => r(s)); });
const SHOTS = path.join(__dirname, 'shots'); fs.mkdirSync(SHOTS, { recursive: true });
const SUPA_JS = fs.readFileSync(require.resolve('@supabase/supabase-js/dist/umd/supabase.js'));
const FONTS = process.env.LID_FONT_CSS ? fs.readFileSync(process.env.LID_FONT_CSS, 'utf8') : '';
const UID = '44444444-4444-4444-8444-444444444444';

(async () => {
  console.log('Phone: long conversations, the keyboard, skipped lenses');
  const db = await freshDb();
  const supa = supabaseStub(db), cl = claudeStub();
  const supaSrv = await listen(supa.handler), clSrv = await listen(cl.handler);
  const base = (s) => 'http://127.0.0.1:' + s.address().port;
  const config = { supabaseUrl: base(supaSrv), supabaseAnonKey: 'anon-key' };
  const appSrv = await listen(createApp({
    config, supabase: createSupabase({ url: config.supabaseUrl, anonKey: 'anon-key' }),
    ask: createClaude({ apiKey: 'test-key', model: 'claude-test', baseUrl: base(clSrv) })
  }));
  const APP = base(appSrv);
  const call = async (action, args) => {
    const r = await fetch(APP + '/api/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-' + UID }, body: JSON.stringify({ args: args || {} }) });
    const t = await r.text();
    if (!r.ok) throw new Error(action + ' ' + r.status + ' ' + t);
    return t;
  };

  // A returning person, mid-way through Money: two lenses explored with several turns each, one skipped.
  await db.query(`insert into auth.users (id, email) values ($1, 'ana@example.com')`, [UID]);
  await call('createUser', { name: 'Ana', is18: true });
  await call('savePrefs', { prefs: { aiConsent: true, guideSeen: true, entry: 'why', premiseHeard: true } });
  await call('startArea', { area: 'Money' });
  for (let i = 1; i <= 4; i++) await call('coach', { context: 'explore:Money', mode: 'chat', message: 'Father figure, thought ' + i + ': money meant safety in our house, and spending felt like a small betrayal of that.' });
  await call('advanceLens', { area: 'Money' });
  await call('advanceLens', { area: 'Money', skip: true });
  for (let i = 1; i <= 4; i++) await call('coach', { context: 'explore:Money', mode: 'chat', message: 'Admired figure, thought ' + i + ': my mentor gave money away freely and never seemed short of it.' });
  await call('advanceLens', { area: 'Money' });
  await call('coach', { context: 'explore:Money', mode: 'chat', message: 'Society says more is always better.' });
  const total = (await db.query(`select count(*)::int n from public.messages where context = 'explore:Money'`)).rows[0].n;

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'light' });
  const pg = await ctx.newPage();
  const errors = [];
  pg.on('pageerror', (e) => errors.push(e.message));
  await pg.route('https://cdn.jsdelivr.net/**', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: SUPA_JS, headers: { 'Access-Control-Allow-Origin': '*' } }));
  await pg.route('https://fonts.googleapis.com/**', (r) => FONTS ? r.fulfill({ status: 200, contentType: 'text/css', body: FONTS }) : r.abort());
  await pg.route('https://fonts.gstatic.com/**', (r) => r.abort());

  await pg.goto(APP + '/');
  await pg.waitForSelector('#signinForm');
  await pg.click('[data-act=pwMode]');
  await pg.fill('#si-email', 'ana@example.com'); await pg.fill('#si-pw', 'let-me-in-1');
  await pg.click('#signinForm button[type=submit]');
  await pg.waitForSelector('[data-act=goCtx][data-ctx="explore:Money"]', { timeout: 15000 });
  await pg.click('[data-act=goCtx][data-ctx="explore:Money"]');
  await pg.waitForSelector('.home .earlier', { timeout: 15000 });
  await pg.waitForFunction(() => !document.getElementById('pending'));
  await pg.waitForTimeout(400);

  // 1. The conversation opens at the lens in progress.
  const shown = await pg.$$eval('#stream .msg, #stream .divider', (els) => els.length);
  ok(shown < total && /Show the earlier conversation/.test(await pg.textContent('.earlier')), 'a long Exploration conversation opens folded: ' + shown + ' of ' + total + ' turns shown');
  ok(/Now: lens 4 of 7 · Society/.test(await pg.textContent('#stream .divider')), 'it starts at the lens in progress (Society)');
  ok(/Explored so far: Father figure, Admired figure\. Skipped: Mother figure\./.test(await pg.textContent('.earlier')), 'a line says what was explored and skipped before');
  const latest = await pg.$eval('#stream .msg.coach:last-of-type', (el) => { const r = el.getBoundingClientRect(); return { top: r.top, h: innerHeight }; });
  ok(latest.top >= 0 && latest.top < latest.h * 0.7, 'on the phone, the page lands on MAIA\'s latest words, with no scrolling through the history');
  await pg.screenshot({ path: path.join(SHOTS, 'P1-explore-return-phone.png') });

  // 2. The reply box stays above the keyboard.
  await pg.focus('#msg');
  await pg.setViewportSize({ width: 390, height: 470 }); // the iPhone app shrinks the view to the space above the keyboard
  await pg.waitForTimeout(600);
  const box = await pg.$eval('#msg', (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: innerHeight }; });
  ok(box.top >= 0 && box.bottom <= box.h, 'with the keyboard open, the reply box is fully in view (' + Math.round(box.top) + '–' + Math.round(box.bottom) + ' of ' + box.h + 'px)');
  const send = await pg.$eval('#compose button[type=submit]', (el) => { const r = el.getBoundingClientRect(); return r.bottom <= innerHeight && r.top >= 0; });
  ok(send, 'and so is the Send button');
  await pg.screenshot({ path: path.join(SHOTS, 'P2-keyboard-phone.png') });
  // Scrolling back up through the conversation keeps the reply box at the bottom of the screen.
  await pg.evaluate(() => window.scrollBy(0, -260));
  await pg.waitForTimeout(200);
  const stuck = await pg.$eval('#compose', (el) => { const r = el.getBoundingClientRect(); return Math.abs(r.bottom - innerHeight) < 2; });
  ok(stuck, 'reading back up, the reply box stays pinned to the bottom of the screen');
  // A field inside a dialog, too: closing the area opens one with text boxes.
  await pg.setViewportSize({ width: 390, height: 844 });
  await pg.click('#compose [data-act=pickSkipped]');

  // 3. Return to the skipped lens.
  await pg.waitForFunction(() => /Lens 2 of 7 · Mother figure/.test((document.querySelector('.chat-head') || {}).textContent || ''), null, { timeout: 15000 });
  await pg.waitForFunction(() => !document.getElementById('pending'), null, { timeout: 15000 });
  const sys = cl.seen[cl.seen.length - 1].body.system.map((x) => x.text).join('\n');
  ok(/CURRENT Lens 2 of 7 · Mother figure/.test(sys) && /skipped this lens earlier/.test(sys), 'returning to the skipped Mother figure lens makes it current, and MAIA picks it up gently');
  ok(/returned to the Mother figure lens/.test(await pg.textContent('#stream')), 'the conversation marks the return');
  ok(!(await pg.$('[data-act=pickSkipped]')), 'with nothing skipped, the return button goes away');
  await pg.screenshot({ path: path.join(SHOTS, 'P3-lens-return-phone.png') });
  // Show the earlier conversation.
  await pg.click('[data-act=showEarlier]');
  const all = await pg.$$eval('#stream .msg, #stream .divider', (els) => els.length);
  const totalNow = (await db.query(`select count(*)::int n from public.messages where context = 'explore:Money'`)).rows[0].n;
  ok(all === totalNow && !(await pg.$('.earlier')), 'Show the earlier conversation brings back all of it');

  // Desktop: the lens list in the brief offers a way back to a skipped lens.
  await call('advanceLens', { area: 'Money', skip: true });
  const desk = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
  const dp = await desk.newPage();
  dp.on('pageerror', (e) => errors.push('desktop: ' + e.message));
  await dp.route('https://cdn.jsdelivr.net/**', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: SUPA_JS, headers: { 'Access-Control-Allow-Origin': '*' } }));
  await dp.route('https://fonts.googleapis.com/**', (r) => FONTS ? r.fulfill({ status: 200, contentType: 'text/css', body: FONTS }) : r.abort());
  await dp.route('https://fonts.gstatic.com/**', (r) => r.abort());
  await dp.goto(APP + '/');
  await dp.waitForSelector('#signinForm');
  await dp.click('[data-act=pwMode]');
  await dp.fill('#si-email', 'ana@example.com'); await dp.fill('#si-pw', 'let-me-in-1');
  await dp.click('#signinForm button[type=submit]');
  await dp.waitForSelector('[data-act=goCtx][data-ctx="explore:Money"]', { timeout: 15000 });
  await dp.click('[data-act=goCtx][data-ctx="explore:Money"]');
  await dp.waitForSelector('.lens-back', { timeout: 15000 });
  await dp.waitForFunction(() => !document.getElementById('pending'));
  const st = await dp.$eval('#stream', (el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  ok(st < 4, 'on desktop the conversation box opens scrolled to the latest turn');
  ok(/Skipped · return/.test(await dp.textContent('.lens-back')), 'the lens list marks the skipped lens with a way back');
  await dp.waitForTimeout(500);
  await dp.screenshot({ path: path.join(SHOTS, 'P4-lens-back-desktop.png') });
  await dp.click('.lens-back');
  await dp.waitForFunction(() => /Lens 2 of 7 · Mother figure/.test((document.querySelector('.chat-head') || {}).textContent || ''), null, { timeout: 15000 });
  ok(true, 'and tapping it returns to that lens');

  ok(errors.length === 0, 'no errors in the browser' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  [supaSrv, clSrv, appSrv].forEach((s) => s.close());
  console.log('phone checks passed');
})().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
