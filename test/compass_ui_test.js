// The tester-feedback round (P1–P3) in a real browser: the return card, closing a small step with what it taught,
// weighing a decision against the design (options, decision card, choice), staying put after a save, ripples,
// editing in Record with a diff, typing an area's name, pinning a sentence, and version one on one page.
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
const UID = '66666666-6666-4666-8666-666666666666';
const soon = new Date(Date.now() + 19 * 86400000).toISOString().slice(0, 10);

(async () => {
  console.log('Design as a compass, in a browser');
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
  // Danny's situation: a promotion or a nonprofit role, due in under three weeks.
  await db.query(`insert into auth.users (id, email) values ($1, 'danny@example.com')`, [UID]);
  await call('createUser', { name: 'Danny', is18: true, pressing: 'Promotion or the nonprofit role?', deadline: soon });
  await call('savePrefs', { prefs: { aiConsent: true, guideSeen: true, entry: 'how', seenRelease: '9999' } });
  await call('saveElement', { element: 'Vision', statement: 'A city where young people find mentors.', status: 'Draft' });
  await call('saveElement', { element: 'Strategy', statement: 'Evenings for mentoring; no late meetings.', status: 'Draft' });
  await call('saveElement', { element: 'Vision', statement: 'A city where every young person finds a mentor.', status: 'Approved', changeNote: 'Every, not some' });
  await call('addCommitment', { text: 'Ask two mentors how they chose their work', focus: 'Strategy' });
  // A sitting that ended hours ago: backdate the history so the next visit is a real return.
  await db.query(`update public.messages set timestamp = '2026-12-01T10:00:00Z'`);

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
  const pg = await ctx.newPage();
  const errors = [];
  pg.on('pageerror', (e) => errors.push(e.message));
  await pg.route('https://cdn.jsdelivr.net/**', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: SUPA_JS, headers: { 'Access-Control-Allow-Origin': '*' } }));
  await pg.route('https://fonts.googleapis.com/**', (r) => r.abort());
  await pg.route('https://fonts.gstatic.com/**', (r) => r.abort());
  await pg.goto(APP + '/');
  await pg.waitForSelector('#signinForm');
  await pg.click('[data-act=pwMode]');
  await pg.fill('#si-email', 'danny@example.com'); await pg.fill('#si-pw', 'let-me-in-1');
  await pg.click('#signinForm button[type=submit]');

  // 1. The return card.
  await pg.waitForSelector('.continuity', { timeout: 15000 });
  const cont = await pg.textContent('.continuity');
  ok(/Last time/.test(cont) && /Vision/.test(cont) && /Ask two mentors/.test(cont) && /How did it go/.test(cont), 'a return shows what they last made and asks how the small step went');
  ok(/Promotion or the nonprofit role/.test(cont) && /days left/.test(cont), 'it shows the decision in front of them with its date');
  await pg.waitForTimeout(900); await pg.screenshot({ path: path.join(SHOTS, 'C1-return-card.png') });

  // 2. Close the small step with what it taught.
  await pg.click('.continuity [data-act=commit][data-status=Done]');
  await pg.fill('#st-learned', 'Both said: follow the people, not the title.');
  await pg.click('[data-act=stepSave]');
  await pg.waitForFunction(() => !document.querySelector('#layer .dialog'));
  const step = (await db.query(`select status, reflection from public.commitments`)).rows[0];
  ok(step.status === 'Done' && /follow the people/.test(step.reflection), 'Done is confirmed, and what it taught is kept for the design');

  // 3. Weigh the decision against the design.
  await pg.click('.continuity [data-act=weighProblem]');
  await pg.waitForFunction(() => /Decision/.test((document.querySelector('.chat-head') || {}).textContent || ''), null, { timeout: 15000 });
  await pg.waitForFunction(() => !document.getElementById('pending') && document.querySelectorAll('.msg.coach').length >= 1, null, { timeout: 15000 });
  const dsys = cl.seen[cl.seen.length - 1].body.system[1].text;
  ok(/decision workspace/.test(dsys) && /Never recommend/.test(dsys) && /shorter route/.test(dsys), 'the workspace opens with Maia, who never chooses and offers the shorter route because the date is close');
  ok(/days left/.test(await pg.textContent('.chat-head')), 'the date stays in view at the top of the conversation');
  await pg.click('[data-act=decEdit]');
  const optInputs = await pg.$$('#layer .dec-opt');
  await optInputs[0].fill('Take the promotion'); await optInputs[1].fill('Join the nonprofit');
  await pg.click('[data-act=decSave]');
  await pg.waitForFunction(() => !document.querySelector('#layer .dialog'));
  await pg.click('[data-act=decCard]');
  await pg.waitForSelector('.opt-card', { timeout: 15000 });
  ok((await pg.$$('.opt-card')).length === 2 && /Fit/.test(await pg.textContent('.opt-card')) && /Try first/.test(await pg.textContent('.opt-card')), 'the decision card sets each option against the design: fit, tension, unknowns, an experiment');
  ok(/Never a verdict/.test(await pg.textContent('.rail')), 'the card says plainly it is not a verdict');
  await pg.waitForTimeout(900); await pg.screenshot({ path: path.join(SHOTS, 'C2-decision-card.png'), fullPage: true });
  await pg.click('[data-act=decDecide]');
  await pg.click('#layer [data-act=decPick][data-v="Join the nonprofit"]');
  await pg.fill('#dec-why', 'It is the Tuesday that sounds like me.');
  await pg.click('[data-act=decSaveChoice]');
  await pg.waitForFunction(() => /Chose: Join the nonprofit/.test((document.querySelector('.rail') || {}).textContent || ''));
  const prob = (await db.query(`select status from public.parked_problems`)).rows[0];
  ok(prob.status === 'Resolved', 'recording the choice resolves the pressing problem');

  // 4. Strategy rests on the revised Vision: flagged; and a save stays put.
  await pg.click('.path button[data-key="Strategy"]');
  await pg.waitForSelector('.ripple-note', { timeout: 15000 });
  ok(/Check against Vision/.test(await pg.textContent('.ripple-note')), 'Strategy, built on an earlier Vision, asks to be checked against it');
  await pg.waitForFunction(() => !document.getElementById('pending'), null, { timeout: 15000 });
  await pg.click('[data-act=capture]');
  await pg.waitForSelector('#cap-text');
  ok(/Approved/.test(await pg.textContent('.save-choice')) && /Draft/.test(await pg.textContent('.save-choice')), 'the capture dialog explains approved and draft');
  await pg.click('[data-act=saveEl][data-status=Draft]');
  await pg.waitForSelector('.saved-bar', { timeout: 15000 });
  ok(/Strategy/.test(await pg.textContent('.chat-head')) && /Continue/.test(await pg.textContent('.saved-bar')) && /Stop here/.test(await pg.textContent('.saved-bar')), 'after a save the conversation stays put, confirms it, and offers Continue, Review or Stop');
  ok(!(await pg.$('.ripple-note')), 'a new version clears the ripple');
  await pg.waitForTimeout(900); await pg.screenshot({ path: path.join(SHOTS, 'C3-saved-stays.png') });

  // 5. Edit directly in Record, and see what changed.
  await pg.click('#nav [data-view=design]');
  await pg.waitForSelector('.layer');
  await pg.click('[data-act=editEl][data-key=Vision]');
  await pg.fill('#cap-text', 'A city where every young person finds a mentor, and every mentor finds joy.');
  await pg.click('[data-act=saveEl][data-status=Approved]');
  await pg.waitForFunction(() => !document.querySelector('#layer .dialog'));
  ok(cl.seen.filter((x) => /Propose a draft/.test(JSON.stringify(x.body.messages))).length === 1, 'editing in Record costs no coaching turn');
  await pg.click('#el-Vision details summary');
  ok(/joy/.test((await pg.$$eval('#el-Vision .diff ins', (els) => els.map((e) => e.textContent).join(' ')))) && !!(await pg.$('#el-Vision [data-act=restoreEl]')), 'history shows what changed word by word, with a way to restore an earlier version');
  await pg.waitForTimeout(500); await pg.screenshot({ path: path.join(SHOTS, 'C4-record-diff.png') });

  // 6. Typing an area's name opens it; pin a sentence.
  await pg.click('#nav [data-view=home]');
  await pg.waitForSelector('.home .chat');
  await pg.click('.path button[data-key="exploration"]');
  await pg.waitForSelector('.stones', { timeout: 15000 });
  await pg.waitForFunction(() => !document.getElementById('pending'), null, { timeout: 15000 });
  await pg.fill('#msg', "Let's do career"); await pg.keyboard.press('Enter');
  await pg.waitForFunction(() => /Exploring Career/.test((document.querySelector('.chat-head') || {}).textContent || ''), null, { timeout: 15000 });
  ok(/choosing an area/.test(await pg.textContent('.carried')) && /career/.test(await pg.textContent('.carried')), 'typing an area\'s name opens it, and the lines that led there stay in view');
  await pg.waitForFunction(() => !document.getElementById('pending'), null, { timeout: 15000 });
  await pg.fill('#msg', 'My dad said a career is a ladder. I never wanted ladders.'); await pg.keyboard.press('Enter');
  await pg.waitForFunction(() => !document.getElementById('pending') && document.querySelector('.msg.me [data-act=pinMsg]'), null, { timeout: 15000 });
  await pg.click('.msg.me [data-act=pinMsg] >> nth=-1');
  await pg.click('#layer [data-act=pinKind][data-v=inherited]');
  await pg.click('[data-act=pinSave]');
  await pg.waitForFunction(() => /a career is a ladder/.test((document.querySelector('.pins') || {}).textContent || ''));
  ok(/Inherited/.test(await pg.textContent('.pins')), 'a pinned sentence sits beside the conversation, sorted as inherited');
  const sysNote = await pg.textContent('.divider.sys');
  ok(/Career · Lens 1 of 7 · Father figure/.test(sysNote) && !/You /.test(sysNote), 'the app\'s own notes show as quiet system text, not in the person\'s voice');
  await pg.waitForTimeout(900); await pg.screenshot({ path: path.join(SHOTS, 'C5-pins.png') });

  // 7. Version one on one page.
  await pg.click('#nav [data-view=design]'); await pg.waitForSelector('.layer');
  await pg.click('[data-act=nav][data-view=v1]');
  await pg.waitForSelector('.v1');
  ok((await pg.$$('.v1-el')).length >= 9 && /every mentor finds joy/.test(await pg.textContent('.v1')), 'the whole design reads on one page');

  ok(errors.length === 0, 'no errors in the page' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  [supaSrv, clSrv, appSrv].forEach((s) => s.close());
  console.log('compass checks passed');
})().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
