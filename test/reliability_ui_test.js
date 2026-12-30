// What a person sees when things go wrong, in a real browser against the real server and the stand-in Supabase and
// Claude: a message that never reached Maia is kept to send again (even after a reload), a conversation that fails to
// open says so with Try again, an unfinished draft is flagged before saving, and ending a session offers the step
// agreed in the conversation. Screenshots land in test/shots/.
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
const UID = '55555555-5555-4555-8555-555555555555';

(async () => {
  console.log('When things go wrong, in a browser');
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
    const t = await r.text(); if (!r.ok) throw new Error(action + ' ' + t); return t;
  };
  await db.query(`insert into auth.users (id, email) values ($1, 'sam@example.com')`, [UID]);
  await call('createUser', { name: 'Sam', is18: true });
  await call('savePrefs', { prefs: { aiConsent: true, guideSeen: true, entry: 'how', focus: 'element:Strategy' } });
  await call('coach', { context: 'element:Strategy', mode: 'chat', message: 'I want my evenings back.' });

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
  const pg = await ctx.newPage();
  const errors = [];
  pg.on('pageerror', (e) => errors.push(e.message));
  await pg.route('https://cdn.jsdelivr.net/**', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: SUPA_JS, headers: { 'Access-Control-Allow-Origin': '*' } }));
  await pg.route('https://fonts.googleapis.com/**', (r) => r.abort());
  await pg.route('https://fonts.gstatic.com/**', (r) => r.abort());
  const signIn = async () => {
    await pg.goto(APP + '/');
    await pg.waitForSelector('#signinForm, [data-act=goCtx][data-ctx="element:Strategy"]', { timeout: 15000 });
    if (await pg.$('#signinForm')) {
      await pg.click('[data-act=pwMode]');
      await pg.fill('#si-email', 'sam@example.com'); await pg.fill('#si-pw', 'let-me-in-1');
      await pg.click('#signinForm button[type=submit]');
    }
    await pg.waitForSelector('[data-act=goCtx][data-ctx="element:Strategy"]', { timeout: 15000 });
    await pg.click('[data-act=goCtx][data-ctx="element:Strategy"]');
    await pg.waitForSelector('#stream .msg.coach', { timeout: 15000 });
    await pg.waitForFunction(() => !document.getElementById('pending'));
  };
  await signIn();

  // 1. A message that never reaches the server is kept, even across a reload, and can be sent again.
  await pg.route('**/api/coach', (r) => r.abort('connectionreset'));
  await pg.fill('#msg', 'Saying no to late meetings would change everything.');
  await pg.click('#compose button[type=submit]');
  await pg.waitForSelector('.msg.unsent');
  ok(/Not sent yet/.test(await pg.textContent('.msg.unsent')) && /Saying no to late meetings/.test(await pg.textContent('.msg.unsent')), 'a message that never reached Maia stays on screen, marked "Not sent yet"');
  ok(/could not be reached|dropped/.test(await pg.textContent('.coach-err')), 'with a plain message about the connection');
  await pg.screenshot({ path: path.join(SHOTS, 'R1-unsent.png') });
  await pg.unroute('**/api/coach');
  await pg.reload();
  await pg.waitForSelector('.msg.unsent', { timeout: 15000 });
  ok(/Saying no to late meetings/.test(await pg.textContent('.msg.unsent')), 'it is still there after closing and reopening the app');
  await pg.click('[data-act=resend]');
  await pg.waitForFunction(() => !document.querySelector('.msg.unsent') && !document.getElementById('pending'), null, { timeout: 15000 });
  const sent = (await db.query(`select count(*)::int n from public.messages where content = 'Saying no to late meetings would change everything.'`)).rows[0].n;
  ok(sent === 1 && /Take your time/.test(await pg.textContent('#stream .msg.coach:last-of-type')), 'Send again delivers it once, and Maia answers it');

  // 2. A conversation that can't be opened says so, with Try again.
  await pg.route('**/api/getMessages', (r) => r.abort('connectionreset'));
  await pg.click('[data-act=today]');
  await pg.waitForSelector('[data-act=goCtx][data-ctx="element:Strategy"]');
  await pg.waitForTimeout(1500);
  await pg.click('[data-act=goCtx][data-ctx="element:Strategy"]');
  await pg.waitForSelector('[data-act=reopenCtx]', { timeout: 15000 });
  await pg.waitForTimeout(1500);
  ok(!/Opening the conversation/.test(await pg.textContent('#stream')), 'a conversation that fails to open never sits on "Opening the conversation…"');
  await pg.unroute('**/api/getMessages');
  await pg.click('[data-act=reopenCtx]');
  await pg.waitForSelector('#stream .msg.coach', { timeout: 15000 });
  ok(!(await pg.$('[data-act=reopenCtx]')), 'Try again opens it');

  // 3. An unfinished draft is flagged, and saving it as it is takes a second, deliberate tap.
  cl.script.push({ text: '- Evenings: family dinner, no laptop\n- Saying no to:' });
  await pg.click('[data-act=capture]');
  await pg.waitForSelector('#cap-text');
  ok(/may be unfinished/.test(await pg.textContent('.warn-note')), 'a draft that stops mid-section carries a warning');
  await pg.waitForTimeout(700);
  await pg.screenshot({ path: path.join(SHOTS, 'R2-unfinished-draft.png') });
  await pg.click('[data-act=saveEl][data-status=Draft]');
  ok(/still ends mid-thought/.test(await pg.textContent('.warn-note')) && await pg.isVisible('#cap-text'), 'saving it as it is asks once more instead of saving straight away');
  await pg.fill('#cap-text', '- Evenings: family dinner, no laptop\n- Saying no to: meetings after 5pm');
  await pg.click('[data-act=saveEl][data-status=Draft]');
  await pg.waitForFunction(() => !document.querySelector('#cap-text'), null, { timeout: 15000 });
  ok(true, 'once finished, it saves on the first tap');

  // 4. Ending a session offers the step agreed in the conversation.
  await pg.click('[data-act=goCtx][data-ctx="element:Strategy"]').catch(() => {});
  await pg.waitForSelector('#msg');
  await pg.fill('#msg', 'This week I will walk after dinner instead of checking email.');
  await pg.click('#compose button[type=submit]');
  await pg.waitForFunction(() => !document.getElementById('pending') && !document.querySelector('#compose button[disabled]'), null, { timeout: 15000 });
  await pg.click('[data-act=endSession]');
  await pg.waitForFunction(() => /walk after dinner/.test((document.getElementById('cm-text') || {}).value || ''), null, { timeout: 15000 });
  ok(/from your conversation/.test(await pg.textContent('#cm-hint')), 'ending a session fills in the small step agreed with Maia, and says where it came from');
  await pg.waitForTimeout(700);
  await pg.screenshot({ path: path.join(SHOTS, 'R3-small-step.png') });

  ok(errors.length === 0, 'no errors in the page' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  [supaSrv, clSrv, appSrv].forEach((s) => s.close());
  console.log('reliability checks passed');
})().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
