// The iPhone app's page in a browser: dist/app as Capacitor ships it, served from its own origin, calling the real
// server across origins (CORS) and the stand-in Supabase. A stand-in native layer records haptics and reminders.
// Run after: LID_API_BASE=https://app.example.test LID_SUPABASE_URL=… npm run build:app  (this test builds it itself)
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const { freshDb } = require('./pg_stub');
const { supabaseStub, claudeStub } = require('./stubs');
const { createApp } = require('../server/app');
const { createSupabase } = require('../server/supabase');
const { createClaude } = require('../server/claude');

const ok = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('  ✓', m); };
const listen = (h) => new Promise((r) => { const s = http.createServer(h).listen(0, '127.0.0.1', () => r(s)); });
const SHOTS = path.join(__dirname, 'shots'); fs.mkdirSync(SHOTS, { recursive: true });
const ROOT = path.join(__dirname, '..');

// Stands in for Capacitor's native bridge: says it is an iPhone, and records what the page asks of each plugin.
const FAKE_CAPACITOR = `window.__native = [];
window.Capacitor = { isNativePlatform: function(){ return true; }, getPlatform: function(){ return 'ios'; },
  registerPlugin: function(name){ return new Proxy({}, { get: function(_, method){ return function(arg){
    window.__native.push({ plugin:name, method:method, arg:arg });
    if (method === 'requestPermissions') return Promise.resolve({ display:'granted' });
    return Promise.resolve({});
  }; } }); } };`;

(async () => {
  console.log('iPhone app bundle in a browser');
  const db = await freshDb();
  const supa = supabaseStub(db), cl = claudeStub();
  const supaSrv = await listen(supa.handler), clSrv = await listen(cl.handler);
  const base = (s) => 'http://127.0.0.1:' + s.address().port;

  // The page is served from its own origin, like capacitor://localhost on the phone.
  const appDir = path.join(ROOT, 'dist', 'app');
  const pageSrv = await listen((req, res) => {
    const f = path.join(appDir, (new URL(req.url, 'http://x').pathname.replace(/^\/$/, '/index.html')));
    if (!f.startsWith(appDir) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': f.endsWith('.js') ? 'application/javascript' : 'text/html' }); res.end(fs.readFileSync(f));
  });
  const pageOrigin = base(pageSrv);
  const server = await listen(createApp({
    config: { supabaseUrl: base(supaSrv), supabaseAnonKey: 'anon-key', extraOrigins: [pageOrigin] },
    supabase: createSupabase({ url: base(supaSrv), anonKey: 'anon-key' }),
    ask: createClaude({ apiKey: 'test-key', model: 'claude-test', baseUrl: base(clSrv) })
  }));
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build_app.js')], {
    env: Object.assign({}, process.env, { LID_API_BASE: 'https://app.example.test', LID_SUPABASE_URL: base(supaSrv), LID_SUPABASE_ANON_KEY: 'anon-key' }), stdio: 'inherit'
  });
  const html = fs.readFileSync(path.join(appDir, 'index.html'), 'utf8');
  ok(!/cdn\.jsdelivr|src="\/config\.js"/.test(html) && /src="supabase\.js"/.test(html) && /src="capacitor\.js"/.test(html), 'the app carries its own sign-in library and settings, with nothing loaded from a CDN');
  ok(!/Watts/.test(html) && !/test-key/.test(html), 'the app bundle carries no voice note and no server secret');
  // Point the page at the test server: same bundle, the server address swapped for the local one.
  fs.writeFileSync(path.join(appDir, 'index.html'), html.replace('"https://app.example.test"', JSON.stringify(base(server))));

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: 'light', isMobile: true, hasTouch: true });
  const pg = await ctx.newPage();
  const errors = [];
  pg.on('pageerror', (e) => errors.push(e.message));
  pg.on('response', (r) => { if (r.status() >= 400 && !/fonts|\/api\/getState$/.test(r.url())) errors.push(r.status() + ' ' + r.url()); });
  await pg.route('**/capacitor.js', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: FAKE_CAPACITOR }));
  await pg.route('https://fonts.googleapis.com/**', (r) => r.abort());
  await pg.route('https://fonts.gstatic.com/**', (r) => r.abort());

  await pg.goto(pageOrigin + '/');
  await pg.waitForSelector('#signinForm');
  ok(true, 'the app opens on the sign-in screen');
  await pg.fill('#si-email', 'new.person@example.com'); await pg.click('#signinForm button[type=submit]');
  await pg.waitForSelector('#codeForm');
  ok(!(await pg.isVisible('text=open the link')), 'in the app, the email asks only for the code: links would open the browser instead');
  const otp = supa.calls.otp.slice(-1)[0];
  ok(otp.email === 'new.person@example.com', 'a brand-new person can ask for a code, no invitation needed');
  await pg.fill('#si-code', '123456'); await pg.click('#codeForm button[type=submit]');
  await pg.waitForSelector('#onboard', { timeout: 15000 });
  ok(true, 'the code signs in inside the app and the server answers across origins');
  await pg.fill('#ob-name', 'Ana'); await pg.check('#ob-adult'); await pg.click('#onboard button[type=submit]');
  await pg.waitForSelector('.consent');
  ok(cl.seen.length === 0, 'the permission screen comes before anything reaches the AI');
  await pg.waitForTimeout(500); await pg.screenshot({ path: path.join(SHOTS, 'A1-consent-app.png') });
  await pg.click('[data-act=aiAllow]');
  await pg.waitForSelector('.dialog.guide', { timeout: 15000 });
  ok(await pg.evaluate(() => window.__native.some((c) => c.plugin === 'Haptics')), 'allowing gives a small haptic acknowledgement');
  await pg.keyboard.press('Escape');
  await pg.waitForFunction(() => !document.getElementById('pending') && document.querySelectorAll('.home .msg.coach').length >= 1, null, { timeout: 15000 });
  for (let i = 0; i < 50 && !cl.seen.length; i++) await pg.waitForTimeout(100);
  ok(cl.seen.length >= 1 && /Take your time/.test(await pg.textContent('.home .msg.coach >> nth=-1')), 'MAIA answers in the app once permission is given');
  await pg.waitForTimeout(800); await pg.screenshot({ path: path.join(SHOTS, 'A2-design-app.png') });

  await pg.click('#nav [data-view=you]');
  await pg.waitForSelector('[data-act=reminderSet]');
  ok(true, 'in the app, You offers a daily reminder on this device');
  await pg.fill('#rm-time', '07:30'); await pg.click('[data-act=reminderSet]');
  await pg.waitForSelector('text=On, every day at 07:30.');
  const sched = await pg.evaluate(() => window.__native.filter((c) => c.plugin === 'LocalNotifications' && c.method === 'schedule').slice(-1)[0]);
  const n = sched && sched.arg.notifications[0];
  ok(n && n.schedule.on.hour === 7 && n.schedule.on.minute === 30 && !/Ana/.test(n.title + n.body), 'the reminder is scheduled on the device, daily at the chosen time, with nothing from the design in it');
  await pg.waitForTimeout(500); await pg.screenshot({ path: path.join(SHOTS, 'A3-you-app.png'), fullPage: true });
  await pg.click('[data-act=reminderOff]');
  await pg.waitForSelector('[data-act=reminderSet]:has-text("Turn on")');
  ok(await pg.evaluate(() => window.__native.some((c) => c.plugin === 'LocalNotifications' && c.method === 'cancel')), 'turning the reminder off cancels it on the device');
  ok(!(await pg.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), 'no sideways scrolling on the phone');
  ok(errors.length === 0, 'no errors in the app' + (errors.length ? ': ' + errors.join(' | ') : ''));

  await browser.close();
  [supaSrv, clSrv, pageSrv, server].forEach((s) => s.close());
  fs.rmSync(appDir, { recursive: true, force: true });
  console.log('app bundle checks passed');
})().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
