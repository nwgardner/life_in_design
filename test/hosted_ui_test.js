// Hosted mode in a real browser: the real server and the real supabase-js sign-in library, against the stand-in
// Supabase (PGlite) and Claude. Walks open sign-up with an emailed code (and the switch that closes it), the magic link,
// onboarding, permission for AI replies, a streamed coach reply, staying signed in across a reload, signing out,
// a password sign-in, and deleting the account. Screenshots land in test/shots/.
// Optional: LID_FONT_CSS=path/to/fonts.css for real fonts in screenshots.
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

(async () => {
  console.log('Hosted app in a browser');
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

  const browser = await chromium.launch();
  const errors = [];
  for (const [name, viewport, scheme] of [['desktop', { width: 1280, height: 860 }, 'light'], ['phone', { width: 390, height: 844 }, 'dark']]) {
    // The phone visit plays someone who joined before the latest update.
    if (name === 'phone') await db.query(`update public.profiles set created_at = '2026-10-01T12:00:00.000Z'`);
    const ctx = await browser.newContext({ viewport, colorScheme: scheme });
    const pg = await ctx.newPage();
    pg.on('pageerror', (e) => errors.push(name + ': ' + e.message));
    pg.on('console', (m) => { if (m.type() === 'error' && !/fonts|ERR_FAILED|Failed to load resource/.test(m.text())) errors.push(name + ': ' + m.text()); });
    // Expected failures: sign-up while it is closed, a mistyped code, and "no design yet" for a brand-new account.
    const expected = [/\/auth\/v1\/otp$/, /\/auth\/v1\/verify$/, /\/api\/getState$/];
    pg.on('response', (r) => { if (r.status() >= 400 && !/fonts/.test(r.url()) && !expected.some((x) => x.test(new URL(r.url()).pathname))) errors.push(name + ': ' + r.status() + ' ' + r.url()); });
    await pg.route('https://cdn.jsdelivr.net/**', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: SUPA_JS, headers: { 'Access-Control-Allow-Origin': '*' } }));
    await pg.route('https://fonts.googleapis.com/**', (r) => FONTS ? r.fulfill({ status: 200, contentType: 'text/css', body: FONTS }) : r.abort());
    await pg.route('https://fonts.gstatic.com/**', (r) => r.abort());

    await pg.goto(APP + '/');
    await pg.waitForSelector('#signinForm');
    ok(await pg.isVisible('text=Sign in or begin') && await pg.isVisible('text=New here? The same step creates your account.'), name + ': signed-out visitors can sign in or create an account, no invitation needed');
    ok(/\/privacy$/.test(await pg.getAttribute('#signinForm a[href$="/privacy"]', 'href')) && !!(await pg.$('#signinForm a[href$="/terms"]')), name + ': the sign-in screen links the privacy policy and terms');
    await db.exec(`update public.signup_settings set invite_only = true`);
    await pg.fill('#si-email', 'stranger@example.com'); await pg.click('#signinForm button[type=submit]');
    await pg.waitForSelector('#si-err:not([hidden])');
    ok(/isn't taking new sign-ups/.test(await pg.textContent('#si-err')), name + ': with sign-up switched off, a new email is turned away kindly');
    await db.exec(`update public.signup_settings set invite_only = false`);
    if (name === 'desktop') await pg.screenshot({ path: path.join(SHOTS, 'H0-sign-in.png') });
    await pg.fill('#si-email', 'nate@example.com'); await pg.click('#signinForm button[type=submit]');
    await pg.waitForSelector('#codeForm');
    const otp = supa.calls.otp[supa.calls.otp.length - 1];
    ok(otp.email === 'nate@example.com' && otp.create_user !== false, name + ': anyone can ask for a sign-in code, which creates the account if it is new');
    ok(await pg.isVisible('#si-code') && (await pg.getAttribute('#si-code', 'autocomplete')) === 'one-time-code', name + ': the code field lets the phone fill in the code from the email');
    if (name === 'desktop') await pg.screenshot({ path: path.join(SHOTS, 'H1-check-email.png') });

    // Opening the emailed link: Supabase redirects back with the session in the URL hash.
    const uid = (await db.query(`select id from auth.users where email = 'nate@example.com'`)).rows[0].id;
    const exp = Math.floor(Date.now() / 1000) + 3600;
    if (name === 'desktop') {
      // Typing the code from the email (the way the iPhone app signs in).
      await pg.fill('#si-code', '000000'); await pg.click('#codeForm button[type=submit]');
      await pg.waitForSelector('#si-err:not([hidden])');
      ok(/didn't work/.test(await pg.textContent('#si-err')), 'a wrong code is turned away, with a way to get a new one');
      await pg.fill('#si-code', '123 456'); await pg.click('#codeForm button[type=submit]');
      await pg.waitForSelector('#onboard', { timeout: 15000 }).catch(async (e) => { console.log('SCREEN:', (await pg.textContent('main')).slice(-400), JSON.stringify(supa.calls.verify), errors); throw e; });
      ok(await pg.isVisible('text=Signed in as nate@example.com'), 'the emailed code signs in and opens onboarding');
      ok(supa.calls.verify.slice(-1)[0].token === '123456', 'spaces in a typed code are ignored');
      await pg.fill('#ob-name', 'Nate');
      await pg.click('#onboard button[type=submit]');
      await pg.waitForSelector('#ob-err:not([hidden])');
      ok(/18 or older/.test(await pg.textContent('#ob-err')) && (await pg.getAttribute('#ob-adult', 'aria-invalid')) === 'true', 'onboarding asks only for the age answer; it points to that field, not the optional ones');
      await pg.check('#ob-adult');
      await pg.click('#onboard button[type=submit]');
      // Permission for AI replies comes before anything is sent to the AI.
      await pg.waitForSelector('.consent');
      ok(/Anthropic/.test(await pg.textContent('.consent')) && /Inputs/.test(await pg.textContent('.consent')) && cl.seen.length === 0,
        'before the first conversation, the app says what goes to Anthropic and asks permission; nothing has been sent yet');
      await pg.waitForTimeout(600); await pg.screenshot({ path: path.join(SHOTS, 'H1b-consent.png') });
      await pg.click('[data-act=aiNotNow]');
      await pg.waitForSelector('.consent [role=status]');
      ok(cl.seen.length === 0 && await pg.isVisible('.consent [data-act=signOut]'), '"Not now" sends nothing and leaves a way out');
      await pg.click('#nav [data-view=home]');
      await pg.waitForSelector('.consent');
      ok(cl.seen.length === 0, 'even opening the Design page without permission sends nothing, and comes back here');
      await pg.click('[data-act=aiAllow]');
      // First sign-in: the Design page, with the guide to the framework open over it.
      await pg.waitForSelector('.home .chat');
      await pg.waitForSelector('.dialog.guide');
      ok(/iterative design/.test(await pg.textContent('.dialog.guide h2')), 'first sign-in lands on Design with the framework guide open');
      await pg.screenshot({ path: path.join(SHOTS, 'H2a-guide-desktop.png') });
      for (let i = 0; i < 4; i++) await pg.click('.dialog.guide #guideNext');
      ok(/walk it together/.test(await pg.textContent('.dialog.guide h2')) && (await pg.textContent('#guideNext')) === 'Begin', 'the guide walks five steps, ending with how the coach works');
      await pg.screenshot({ path: path.join(SHOTS, 'H2b-guide-step5.png') });
      await pg.click('#guideNext');
      await pg.waitForSelector('.dialog.guide', { state: 'detached' });
      await pg.waitForFunction(() => !document.getElementById('pending') && document.querySelectorAll('.home .msg.coach').length >= 1, null, { timeout: 15000 });
      ok(!(await pg.$('.dialog.whatsnew')) && !(await pg.$('.newpip')) && !(await pg.$('#notice')), 'someone new sees no update notes: everything is new to them');
      ok((await pg.$$('.way[data-entry]')).length === 3 && /Choosing where to begin/.test(await pg.textContent('.chat-head')), 'the pressing problem was optional, and the coach opens by offering three ways in');
      ok((await pg.textContent('#nav button >> nth=0')) === 'Design' && (await pg.textContent('#nav button >> nth=1')) === 'Journey', 'Design is the first tab, beside Journey');
      await pg.screenshot({ path: path.join(SHOTS, 'H2c-design-start.png') });
      await pg.click('.protip');
      await pg.waitForSelector('.dialog.guide');
      ok(/iterative design/.test(await pg.textContent('.dialog.guide h2')), 'the pro tip reopens the guide');
      await pg.keyboard.press('Escape');
      await pg.waitForSelector('.dialog.guide', { state: 'detached' });
      await pg.click('.way[data-entry="why"]');
      await pg.waitForSelector('.stone[data-area="Money"]');
      await pg.waitForFunction(() => /Core Beliefs Exploration/.test(document.querySelector('.chat-head').textContent) && !document.getElementById('pending') && document.querySelectorAll('.home .msg.coach').length >= 1, null, { timeout: 15000 });
      ok(true, 'choosing the foundation opens the Exploration on the Design page, with areas to choose');
      await pg.click('.stone[data-area="Money"]');
      await pg.waitForFunction(() => /Exploring Money/.test(document.querySelector('.chat-head').textContent) && !document.getElementById('pending') && document.querySelectorAll('.msg.coach').length >= 1, null, { timeout: 15000 });
      ok(await pg.isVisible('.home .chat') && await pg.isVisible('text=Lens 1 of 7'), 'choosing an area keeps the conversation on the Design page');
      await pg.fill('#msg', 'My dad saw money as security.'); await pg.keyboard.press('Enter');
      await pg.waitForFunction(() => !document.getElementById('pending') && document.querySelectorAll('.msg.coach').length >= 2, null, { timeout: 15000 })
        .catch(async (e) => { console.log('STREAM:', (await pg.textContent('#stream')).slice(0, 400)); throw e; });
      ok(/Take your time/.test(await pg.textContent('.msg.coach >> nth=-1')), 'the coach answers through the server');
      await pg.waitForTimeout(1500); await pg.screenshot({ path: path.join(SHOTS, 'H2-design-desktop.png') });
      // Any step can be taken up from the Design page.
      await pg.click('.path button[data-key="Strategy"]');
      await pg.waitForFunction(() => /Strategy/.test(document.querySelector('.chat-head').textContent) && !document.getElementById('pending') && document.querySelectorAll('.home .msg.coach').length >= 1, null, { timeout: 15000 });
      ok(await pg.isVisible('[data-act=capture]'), 'any element can be opened from the path on the Design page, whatever is drafted beneath it');

      // Goals: a SMART goal, then a life-long reflection
      await pg.click('#nav [data-view=inputs]'); await pg.click('[data-act=tab][data-tab=goals]');
      await pg.click('.hz[data-h="short"]');
      await pg.waitForSelector('.dialog.goal-ed');
      await pg.fill('#gl-title', 'Run a 10k'); await pg.fill('#gl-s', 'Run 10k without stopping'); await pg.fill('#gl-m', 'Race time on the watch');
      await pg.fill('#gl-t', new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10));
      await pg.selectOption('#gl-el', 'Key Activities');
      await pg.fill('#gl-imp', 'Dark mornings'); await pg.fill('#gl-act', 'Lay out shoes the night before');
      await pg.waitForTimeout(1200); await pg.screenshot({ path: path.join(SHOTS, 'H4-goal-smart.png') });
      await pg.click('[data-act=saveGoal]');
      await pg.waitForSelector('.goal:has-text("Run a 10k")');
      ok(/Plan in place/.test(await pg.textContent('.goal')), 'a SMART goal is added with its obstacle and plan');
      await pg.waitForSelector('.toast:has-text("Badge earned: First Sprout")');
      ok(!!(await pg.$('#nav [data-view=badges] .newpip')), 'a first goal earns a badge, celebrated quietly, with a mark on Badges');
      await pg.click('.goal:has-text("Run a 10k")');
      await pg.check('#gl-done');
      ok(await pg.isVisible('#gl-learned'), 'completing a goal asks what it taught you');
      await pg.fill('#gl-learned', 'Consistency beats intensity');
      await pg.click('[data-act=saveGoal]');
      await pg.waitForSelector('text=Accomplished');
      ok(/Consistency beats intensity/.test(await pg.textContent('.goal.done')), 'the accomplished goal keeps its date and lesson');
      await pg.click('.hz[data-h="mid"]');
      await pg.fill('#gl-title', 'Launch the studio'); await pg.fill('[data-g="d.kr.0.text"]', '10 paying clients');
      await pg.click('[data-act=krAdd]'); await pg.fill('[data-g="d.kr.1.text"]', 'A waiting list');
      await pg.fill('[data-g="d.kr.0.progress"]', '40');
      await pg.click('[data-act=saveGoal]');
      await pg.waitForSelector('.goal:has-text("Launch the studio") .kr >> nth=1');
      ok(true, 'an objective is saved with its key results and progress');
      await pg.click('.hz[data-h="life"]');
      await pg.waitForSelector('.settle');
      ok(!(await pg.$('#gl-become')) && /twilight of your life/.test(await pg.textContent('.settle')), 'the life-long reflection begins by settling into the imagined place');
      await pg.click('[data-act=scene] >> nth=0'); await pg.click('[data-act=settle]');
      await pg.waitForSelector('#gl-become');
      await pg.fill('#gl-become', 'Someone unhurried and kind');
      await pg.waitForTimeout(900); await pg.screenshot({ path: path.join(SHOTS, 'H5-goal-life.png') });
      await pg.click('[data-act=saveGoal]');
      await pg.waitForSelector('.goal:has-text("Who I hope to become")');
      await pg.waitForTimeout(1500); await pg.screenshot({ path: path.join(SHOTS, 'H6-goals-tab.png'), fullPage: true });
      ok(true, 'the reflection is saved among the goals');

      // Life experiences
      await pg.click('[data-act=tab][data-tab=experiences]');
      await pg.click('[data-act=newExp]');
      await pg.fill('#xp-title', 'See the northern lights'); await pg.click('[data-act=xpKind][data-v="Nature"]');
      await pg.fill('#xp-when', 'Before I turn 50'); await pg.fill('#gl-imp', 'Cost');
      await pg.click('[data-act=saveExp]');
      await pg.waitForSelector('.ticket:has-text("northern lights")');
      await pg.click('.ticket:has-text("northern lights")'); await pg.check('#gl-done'); await pg.fill('#gl-learned', 'Awe needs patience');
      await pg.click('[data-act=saveExp]');
      await pg.waitForSelector('.ticket.lived');
      await pg.waitForTimeout(1500); await pg.screenshot({ path: path.join(SHOTS, 'H7-experiences.png'), fullPage: true });
      ok(/Awe needs patience/.test(await pg.textContent('.ticket.lived')), 'a life experience moves to Lived with what it taught');
      // Badges: the v1 score and six paths in three tiers
      await pg.click('#nav [data-view=badges]');
      await pg.waitForSelector('.bcat');
      ok((await pg.$$('.bcat')).length === 6 && (await pg.$$('.bcat .btier')).length === 18 && !!(await pg.$('.bcat.expansion .btier.earned')) && !(await pg.$('#nav [data-view=badges] .newpip')),
        'Badges shows six paths of three stones, the earned one laid, and the mark clears on arrival');
      ok(/of the way to version one/.test(await pg.textContent('.badge-top')), 'the v1 score leads the Badges page');
      await pg.waitForTimeout(1200); await pg.screenshot({ path: path.join(SHOTS, 'H12-badges-desktop.png'), fullPage: true });
      await pg.click('#nav [data-view=home]');
      await pg.waitForSelector('.home .chat');
    } else {
      // Opening the emailed link on the web: Supabase redirects back with the session in the URL hash.
      await pg.goto('about:blank');
      await pg.goto(APP + '/#access_token=token-' + uid + '&expires_at=' + exp + '&expires_in=3600&refresh_token=refresh-1&token_type=bearer&type=magiclink');
      await pg.waitForSelector('.home .chat', { timeout: 15000 });
      ok(!(await pg.url()).includes('access_token'), 'phone: the emailed link also signs in, and the token is cleared from the address bar');
      // Returning after an update: the what's-new window, once, with a mark on each place that changed.
      await pg.waitForSelector('.dialog.whatsnew');
      const allItems = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'releases.json'), 'utf8')).reduce((n, r) => n + r.items.length, 0);
      ok((await pg.$$('.wn-item')).length === allItems && /Give it a try/.test(await pg.textContent('.dialog.whatsnew')), 'phone: returning after an update opens what\'s new, with a nudge to try each thing');
      await pg.waitForTimeout(900); await pg.screenshot({ path: path.join(SHOTS, 'H10-whatsnew-phone.png') });
      ok(!!(await pg.$('#nav [data-view=inputs] .newpip')) && !!(await pg.$('#nav [data-view=home] .newpip')) && !(await pg.$('#nav [data-view=journey] .newpip')), 'the tabs where things changed carry a small mark, and only those');
      await pg.click('[data-act=wnTry][data-key=goals]');
      await pg.waitForSelector('.horizons');
      ok(!(await pg.$('.tabs [data-tab=goals] .newpip')) && !!(await pg.$('.tabs [data-tab=experiences] .newpip')) && !!(await pg.$('#nav [data-view=inputs] .newpip')), '"Give it a try" opens Goals; its mark fades, the trail to the rest stays');
      await pg.click('[data-act=tab][data-tab=experiences]');
      await pg.waitForFunction(() => !document.querySelector('#nav [data-view=inputs] .newpip'));
      ok(true, 'once both new places are visited, the Inputs tab is quiet');
      await pg.click('#nav [data-view=badges]'); await pg.waitForSelector('.bcat');
      ok(!(await pg.$('#nav [data-view=badges] .newpip')), 'visiting Badges clears its mark');
      await pg.click('#nav [data-view=design]'); await pg.waitForSelector('.layer');
      ok(!(await pg.$('#nav [data-view=design] .newpip')), 'visiting Record clears its mark');
      await pg.click('#nav [data-view=home]');
      await pg.waitForSelector('#pathCard .newmark');
      // A new visit opens the Design page fresh: the greeting, a clean conversation, and places to begin.
      ok(/^Good (morning|afternoon|evening), Nate\.$/.test((await pg.textContent('.hero h1')).trim()) && (await pg.textContent('.hero .lede')).trim() === 'What part of your design would you like to work on today?',
        'phone: a new visit greets by time of day and name, and asks what to work on today');
      ok(!!(await pg.$('.today-empty')) && !(await pg.$('.msg')) && /Pick up where you left off: Strategy/.test(await pg.textContent('.picks')) && /meet Maia/.test(await pg.textContent('.chat-head')), 'phone: the conversation starts clean, with a way back to where they left off, and Maia marked new');
      await pg.waitForTimeout(900); await pg.screenshot({ path: path.join(SHOTS, 'H13-today-phone.png') });
      await pg.fill('#msg', 'I think I want to work on my vision'); await pg.keyboard.press('Enter');
      await pg.waitForSelector('.routes [data-act=goCtx][data-ctx="element:Vision"]', { timeout: 15000 });
      ok(!/\[\[open/.test(await pg.textContent('#stream')) && /Work on Vision with Maia/.test(await pg.textContent('.routes')), 'Maia points to the part they chose with a button, not code');
      // Returning to a conversation where Maia's question is still waiting: no new question.
      const callsBefore = cl.seen.length;
      await pg.click('.path button[data-key="Strategy"]');
      await pg.waitForFunction(() => /Strategy/.test(document.querySelector('.chat-head').textContent) && document.querySelectorAll('.msg.coach').length >= 1, null, { timeout: 15000 });
      await pg.waitForTimeout(1500);
      ok(cl.seen.length === callsBefore, 'returning to Strategy, Maia does not ask again while a question is still waiting');
      await pg.waitForFunction(() => !document.querySelector('.newpip') && !document.querySelector('.newmark'));
      ok(true, 'stepping onto the path clears the last mark');
      // An update that lands mid-session shows on the next refresh, as a quiet note in the corner.
      await db.query(`update public.profiles set prefs = (prefs::jsonb - 'seenRelease' - 'explored')::text`);
      await pg.reload();
      await pg.waitForSelector('#notice');
      ok(!(await pg.$('.dialog.whatsnew')) && /Something new/.test(await pg.textContent('#notice')), 'phone: a refresh mid-session gets a quiet note in the corner, not the window');
      await pg.waitForTimeout(1000); await pg.screenshot({ path: path.join(SHOTS, 'H11-notice-phone.png') });
      await pg.click('[data-act=noticeOpen]');
      await pg.waitForSelector('.dialog.whatsnew');
      await pg.waitForSelector('#notice', { state: 'detached' });
      ok(true, 'the note opens what\'s new, and steps aside');
      await pg.keyboard.press('Escape');
      await pg.waitForFunction(() => /Strategy/.test(document.querySelector('.chat-head').textContent) && document.querySelectorAll('.msg.coach').length >= 1, null, { timeout: 15000 });
      ok(!(await pg.$('.dialog.guide')), 'phone: the same account returns to the step it chose on Design, without the guide again');
      await pg.screenshot({ path: path.join(SHOTS, 'H2-design-phone.png'), fullPage: true });
      await pg.click('#nav [data-view=inputs]'); await pg.click('[data-act=tab][data-tab=goals]');
      await pg.waitForSelector('.goal');
      await pg.click('.hz[data-h="long"]'); await pg.waitForSelector('#gl-pic');
      await pg.waitForTimeout(1200); await pg.screenshot({ path: path.join(SHOTS, 'H8-goal-long-phone.png') });
      ok(!(await pg.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), 'phone: the goal editors fit without sideways scrolling');
      await pg.keyboard.press('Escape');
      await pg.click('[data-act=tab][data-tab=experiences]'); await pg.waitForSelector('.ticket');
      await pg.screenshot({ path: path.join(SHOTS, 'H9-experiences-phone.png'), fullPage: true });
      ok(!(await pg.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), 'phone: the experiences ledger fits without sideways scrolling');
    }
    await pg.reload();
    await pg.waitForSelector('.home .chat');
    ok(true, name + ': still signed in after a reload');
    await pg.click('#nav [data-view=you]');
    await pg.waitForSelector('text=Your account');
    ok(!(await pg.isVisible('text=Personal key')), name + ': no personal key in the hosted app');
    ok(/Allowed since/.test(await pg.textContent('main')) && await pg.isVisible('[data-act=deleteAccount]') && await pg.isVisible('[data-act=aiWithdraw]'), name + ': You shows the AI permission, a way to withdraw it, and account deletion');
    ok(!(await pg.$('[data-act=reminderSet]')), name + ': device reminders appear only in the app');
    if (name === 'phone') await pg.screenshot({ path: path.join(SHOTS, 'H3-you-phone.png') });
    ok(!(await pg.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), name + ': no sideways scrolling');
    await pg.click('[data-act=signOut]');
    await pg.waitForSelector('#signinForm');
    ok(true, name + ': signing out returns to the sign-in screen');
    await ctx.close();
  }
  // App Review signs in with a password; then the account is deleted from inside the app.
  let before;
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
    const pg = await ctx.newPage();
    pg.on('pageerror', (e) => errors.push('review: ' + e.message));
    await pg.route('https://cdn.jsdelivr.net/**', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: SUPA_JS, headers: { 'Access-Control-Allow-Origin': '*' } }));
    await pg.route('https://fonts.googleapis.com/**', (r) => FONTS ? r.fulfill({ status: 200, contentType: 'text/css', body: FONTS }) : r.abort());
    await pg.route('https://fonts.gstatic.com/**', (r) => r.abort());
    await pg.goto(APP + '/');
    await pg.waitForSelector('#signinForm');
    await pg.click('[data-act=pwMode]');
    await pg.fill('#si-email', 'nate@example.com'); await pg.fill('#si-pw', 'let-me-in-1');
    await pg.click('#signinForm button[type=submit]');
    await pg.waitForSelector('.home .chat', { timeout: 15000 });
    ok(true, 'an account with a password (as App Review uses) can sign in without email');
    before = (await db.query(`select (select count(*) from public.profiles)::int p, (select count(*) from public.messages)::int m, (select count(*) from public.goals)::int g, (select count(*) from public.life_experiences)::int x, (select count(*) from public.parked_problems)::int k`)).rows[0];
    await pg.click('#nav [data-view=you]');
    await pg.click('[data-act=deleteAccount]');
    await pg.waitForSelector('#del-confirm');
    await pg.waitForTimeout(500); await pg.screenshot({ path: path.join(SHOTS, 'H14-delete-phone.png') });
    await pg.click('[data-act=deleteYes]');
    ok(/Type delete/.test(await pg.textContent('#del-err')), 'deleting asks you to type delete first');
    await pg.fill('#del-confirm', 'delete'); await pg.click('[data-act=deleteYes]');
    await pg.waitForSelector('#signinForm');
    const left = (await db.query(`select (select count(*) from auth.users)::int u, (select count(*) from public.profiles)::int p, (select count(*) from public.messages)::int m, (select count(*) from public.goals)::int g`)).rows[0];
    ok(left.u === 0 && left.p === 0 && left.m === 0 && left.g === 0, 'deleting the account in the app removes the sign-in and the whole design');
    await ctx.close();
  }
  ok(before.p === 1 && before.m >= 3 && before.k === 0 && before.g === 3 && before.x === 1, 'everything was saved in the database: profile, conversation, goals, experiences; nothing parked when nothing was pressing');
  ok(errors.length === 0, 'no errors in the browser' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  [supaSrv, clSrv, appSrv].forEach((s) => s.close());
  console.log('hosted UI checks passed');
})().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
