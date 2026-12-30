// The hosted server end to end: real server code, a stand-in Supabase whose every query runs in Postgres (PGlite)
// under the schema's row-level security, and a stand-in Claude that streams like the real Messages API.
'use strict';
const http = require('http');
const { freshDb } = require('./pg_stub');
const { supabaseStub, claudeStub } = require('./stubs');
const { createApp } = require('../server/app');
const { createSupabase } = require('../server/supabase');
const { createClaude } = require('../server/claude');

const ok = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('  ✓', m); };
const listen = (handler) => new Promise((r) => { const s = http.createServer(handler).listen(0, '127.0.0.1', () => r(s)); });

(async () => {
  console.log('Hosted server');
  const db = await freshDb();
  const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
  await db.query(`insert into auth.users (id, email) values ($1, 'nate@example.com'), ($2, 'friend@example.com')`, [A, B]);

  const supa = supabaseStub(db), cl = claudeStub();
  const supaSrv = await listen(supa.handler), clSrv = await listen(cl.handler);
  const base = (s) => 'http://127.0.0.1:' + s.address().port;
  const config = { supabaseUrl: base(supaSrv), supabaseAnonKey: 'anon-key', coachPerHour: 40 };
  const app = createApp({
    config,
    supabase: createSupabase({ url: config.supabaseUrl, anonKey: 'anon-key' }),
    ask: createClaude({ apiKey: 'test-key', model: 'claude-test', baseUrl: base(clSrv) })
  });
  const appSrv = await listen(app);
  const APP = base(appSrv);

  async function call(action, args, who) {
    const headers = { 'Content-Type': 'application/json' };
    if (who) headers.Authorization = 'Bearer token-' + who;
    const res = await fetch(APP + '/api/' + action, { method: 'POST', headers, body: JSON.stringify({ args: args || {} }) });
    if ((res.headers.get('content-type') || '').includes('ndjson')) {
      const lines = (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
      const done = lines.find((l) => l.t === 'done'), err = lines.find((l) => l.t === 'error');
      return { status: res.status, streamed: lines.filter((l) => l.t === 'text').length, result: done && done.result, error: err && err.error };
    }
    const j = await res.json();
    return { status: res.status, result: j.result, error: j.error };
  }
  const must = async (action, args, who = A) => { const r = await call(action, args, who); if (r.error) throw new Error(action + ': ' + r.error); return r.result; };

  // serving
  let r = await fetch(APP + '/healthz'); ok(r.status === 200, 'health check answers');
  r = await fetch(APP + '/config.js'); const cfgText = await r.text();
  ok(/supabaseUrl/.test(cfgText) && /anon-key/.test(cfgText) && !/test-key/.test(cfgText), 'config.js shares the public Supabase settings and never the Claude key');
  r = await fetch(APP + '/'); const page = await r.text();
  ok(r.status === 200 && /<!doctype html>/i.test(page) && /supabase-js@2\.118\.0/.test(page), 'the app page is served with the pinned sign-in library');
  ok(/frame-ancestors 'none'/.test(r.headers.get('content-security-policy')) && r.headers.get('content-security-policy').includes(config.supabaseUrl), 'the page has a content security policy that allows only Supabase');
  ok(!/Watts/.test(page), 'the page never carries the voice note');
  for (const p of ['privacy', 'terms', 'support']) {
    r = await fetch(APP + '/' + p); const t = await r.text();
    ok(r.status === 200 && /<h1>/.test(t) && !/Watts/.test(t), 'the ' + p + ' page is served for the app stores');
  }
  r = await fetch(APP + '/privacy'); ok(/Anthropic/.test(await r.text()), 'the privacy policy names the AI provider');

  // the iPhone app calls the server from its own origin
  r = await fetch(APP + '/api/getState', { method: 'OPTIONS', headers: { Origin: 'capacitor://localhost', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' } });
  ok(r.status === 204 && r.headers.get('access-control-allow-origin') === 'capacitor://localhost' && /authorization/i.test(r.headers.get('access-control-allow-headers')), 'the iPhone app may call the server');
  r = await fetch(APP + '/api/getState', { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
  ok(!r.headers.get('access-control-allow-origin'), 'other websites may not');

  // auth
  ok((await call('getState', {})).status === 401, 'no sign-in, no data');
  ok((await call('getState', {}, '33333333-3333-4333-8333-333333333333')).status === 401, 'an unknown account is refused');
  const fresh = await call('getState', {}, A);
  ok(fresh.status === 200 && fresh.result && fresh.result.noDesign === true, 'a new account has no design yet, said plainly rather than as an error');

  // onboarding
  const u = await must('createUser', { name: 'Nate', whatBrought: 'Scattered', pressing: 'Should I take the new role?', deadline: '2027-01-20', is18: true, userId: B });
  ok(u.UserID === A && u.Email === 'nate@example.com', 'the design belongs to the signed-in account, whatever id the browser sends');
  ok((await call('createUser', { name: 'Again', is18: true }, A)).status === 409, 'a second design for the same account is refused');
  const noConsent = await call('coach', { context: 'begin', mode: 'open' }, A);
  ok(noConsent.status === 403 && /permission/.test(noConsent.error) && cl.seen.length === 0, 'nothing reaches the AI before the person agrees to it');
  await must('savePrefs', { prefs: { aiConsent: true } });
  const given = JSON.parse((await db.query(`select prefs from public.profiles where user_id = $1`, [A])).rows[0].prefs).aiConsent;
  ok(/^\d{4}-\d{2}-\d{2}T/.test(given), 'agreeing records when permission was given');
  const sess = await must('startSession');
  let st = await must('getState');
  ok(st.parked.length === 1 && st.parked[0].Deadline === '2027-01-20', 'the pressing problem is held, with the date it needs deciding by');

  // exploration with a streamed coach reply
  await must('startArea', { area: 'Money', sessionId: sess.SessionID });
  let c = await call('coach', { context: 'explore:Money', mode: 'open', sessionId: sess.SessionID }, A);
  ok(c.result && c.result.reply && c.streamed > 1, 'the coach reply streams in pieces');
  const sys = cl.seen[cl.seen.length - 1].body.system;
  ok(sys[0].cache_control && /Life in Design Coach/.test(sys[0].text) && /Lens 1 of 7/.test(sys[1].text), 'Claude gets the cached guide and the live context');
  await must('coach', { context: 'explore:Money', mode: 'chat', message: 'My dad saw money as security.' });
  await must('advanceLens', { area: 'Money' });
  for (let i = 0; i < 6; i++) { await must('coach', { context: 'explore:Money', mode: 'chat', message: 'Answer ' + i }); await must('advanceLens', { area: 'Money' }); }
  const draft = (await call('coach', { context: 'explore:Money', mode: 'draft' }, A)).result;
  ok(draft.draft && /^Enough/.test(draft.draft.belief), 'the chosen-belief draft comes back for approval');
  await must('saveChosenBelief', { area: 'Money', belief: draft.draft.belief, why: draft.draft.why });
  await must('startArea', { area: 'Money', sessionId: sess.SessionID });
  const msgs = await must('getMessages', { context: 'explore:Money' });
  ok(msgs.filter((m) => m.Role === 'assistant').length === 8 && msgs[0].Content.startsWith('[note]'), 'the whole conversation is stored in order');
  ok(msgs.filter((m) => /^\[note\] Area: Money/.test(m.Content)).length === 1, 'reopening an area does not add its opening note again');

  // the Design page's beginning conversation
  c = await call('coach', { context: 'begin', mode: 'open' }, A);
  ok(c.result && c.result.reply && /Areas closed so far: Money/.test(cl.seen[cl.seen.length - 1].body.system[1].text), 'the Design page conversation runs through the server with the person\'s progress');
  await must('savePrefs', { prefs: { guideSeen: true } });
  const pr = await db.query(`select prefs from public.profiles where user_id = $1`, [A]);
  ok(JSON.parse(pr.rows[0].prefs).guideSeen === true && JSON.parse(pr.rows[0].prefs).premiseHeard === true, 'seeing the guide and hearing the premise are saved to the profile');

  // design through the stack, with versioning
  ok(/Unknown element/.test((await call('saveElement', { element: 'Wisdom', statement: 'x' }, A)).error), 'only the nine elements can be saved');
  for (const e of ['Core Beliefs', 'Vision', 'Purpose', 'Governing Principles', 'Strategy', 'Relationships', 'Key Activities', 'Resources', 'Methods']) await must('saveElement', { element: e, statement: e + ' v1', status: 'Draft' });
  await must('saveElement', { element: 'Vision', statement: 'Vision v2', status: 'Approved', changeNote: 'Bigger' });
  const dr = await db.query(`select version, status from public.design_record where user_id = $1 and element = 'Vision'`, [A]);
  const hist = await db.query(`select count(*)::int n from public.element_history where user_id = $1 and element = 'Vision'`, [A]);
  ok(dr.rows[0].version === '2' && dr.rows[0].status === 'Approved' && hist.rows[0].n === 2, 'an update replaces the current version and keeps the history');

  // Phase A inputs and the review loop
  await must('saveAssessment', { test: 'clifton', values: { top: ['Learner', 'Strategic', 'Ideation', 'Relator', 'Achiever'] } });
  await must('addJournal', { entry: 'Tuesdays feel stolen.' });
  const rv = (await call('coach', { context: 'iterate', mode: 'review' }, A)).result;
  ok(rv.review && rv.review.Total === '2' && cl.seen[cl.seen.length - 1].body.max_tokens === 8000, 'a congruence review runs and is stored');
  st = await must('getState');
  const how = st.recs.find((x) => x.Layer === 'How');
  const resp = await must('respondRec', { recId: how.RecID, status: 'Accepted', actionText: 'Email in one window after lunch' });
  ok(resp.next.open === 'element:Strategy', 'accepted guidance opens the element it changes');

  // two requests touching the same profile row keep each other's changes
  supa.calls.shapes = [];
  await Promise.all([must('savePrefs', { prefs: { seenRelease: '2026-11-11' } }), must('startArea', { area: 'Career' })]);
  const prof = (await db.query(`select prefs, current_focus from public.profiles where user_id = $1`, [A])).rows[0];
  const shape = supa.calls.shapes.find((x) => x.table === 'profiles' && x.keys.includes('current_focus'));
  ok(JSON.parse(prof.prefs).seenRelease === '2026-11-11' && prof.current_focus === 'Exploration · Career' && shape && !shape.keys.includes('prefs'),
    'changes save only the columns they touched, so simultaneous requests never undo each other');

  // goals and life experiences, stored in their own tables
  st = await must('saveGoal', { horizon: 'long', details: { when: '2030', picture: 'A studio full of light', truths: ['I write every morning', 'We live by the sea'] }, impediments: 'Fear', actions: 'One page a day' });
  const lg = st.goals.find((g) => g.Horizon === 'long');
  await must('saveGoal', { goalId: lg.GoalID, horizon: 'long', title: lg.Title, details: JSON.parse(lg.Details), done: true, completedOn: '2030-06-01', learned: 'It came slowly, then all at once' });
  await must('saveExperience', { title: 'Walk the Camino', category: 'Travel', targetWhen: 'Someday' });
  const gRows = await db.query(`select title, status, completed_on, learned from public.goals where user_id = $1`, [A]);
  const xRows = await db.query(`select title, category from public.life_experiences where user_id = $1`, [A]);
  ok(gRows.rows.length === 1 && gRows.rows[0].title === 'My life 2030' && gRows.rows[0].status === 'Done' && gRows.rows[0].completed_on === '2030-06-01' && xRows.rows[0].category === 'Travel', 'goals and life experiences are saved in Postgres, updated in place');

  // isolation between people
  const sB = await call('getState', { userId: A }, B);
  ok(sB.result && sB.result.noDesign === true, "another person cannot reach Nate's design, even by sending his id");
  await must('createUser', { name: 'Friend', is18: true }, B);
  await must('savePrefs', { prefs: { aiConsent: true } }, B);
  const fB = await must('getState', {}, B);
  ok(fB.user.Name === 'Friend' && fB.design.length === 0 && fB.journal.length === 0 && fB.goals.length === 0 && fB.experiences.length === 0, 'each person sees only their own design');
  const rowsA = await db.query(`select count(*)::int n from public.journal_entries where user_id = $1`, [A]);
  ok(rowsA.rows[0].n === 1, "Nate's journal is untouched by the other account");

  // P0 reliability: replies that run out of room, broken streams, unreadable reviews, drafts, the small step, memory
  cl.script.push({ text: "I'm going to hold", stop: 'max_tokens' }, { text: ' this with you gently. What stands out most?' });
  let t = await call('coach', { context: 'element:Strategy', mode: 'chat', message: 'Where should my evenings go?' }, A);
  ok(t.result && t.result.reply.Content === "I'm going to hold this with you gently. What stands out most?", 'a reply that runs out of room is continued, not cut off');
  ok(/was cut off because it ran out of room/.test(cl.seen[cl.seen.length - 1].body.messages.slice(-1)[0].content), 'Maia is asked to carry on from exactly where it stopped');
  cl.script.push({ text: 'Half a thou', cut: true });
  t = await call('coach', { context: 'element:Strategy', mode: 'chat', message: 'And my mornings?' }, A);
  let strat = await must('getMessages', { context: 'element:Strategy' });
  ok(t.error && /cut off/.test(t.error) && !strat.some((m) => /Half a thou/.test(m.Content)), 'a reply broken off partway is never saved as if it were whole');
  ok(strat.slice(-1)[0].Content === 'And my mornings?', 'the person\'s message is kept, so trying again answers it');
  t = await call('coach', { context: 'element:Strategy', mode: 'chat', message: 'And my mornings?' }, A);
  strat = await must('getMessages', { context: 'element:Strategy' });
  ok(t.result && strat.filter((m) => m.Content === 'And my mornings?').length === 1 && strat.slice(-1)[0].Role === 'assistant', 'sending it again after a dropped connection answers it without saving it twice');
  cl.script.push({ text: '- Mornings: writing before work\n- Saying no to:' });
  t = await call('coach', { context: 'element:Key Activities', mode: 'draft' }, A);
  ok(t.result.draft && t.result.unfinished === true, 'a draft that stops mid-section is flagged as unfinished');
  cl.script.push({ text: 'Draft line one,', stop: 'max_tokens' }, { text: ' and line two.' });
  t = await call('coach', { context: 'element:Key Activities', mode: 'draft' }, A);
  ok(t.result.draft === 'Draft line one, and line two.' && !t.result.unfinished, 'a draft that ran out of room is completed before it is shown');
  await must('coach', { context: 'element:Methods', mode: 'chat', message: 'Maybe I will walk after dinner this week.' });
  t = await call('coach', { context: 'element:Methods', mode: 'step' }, A);
  ok(/walk after dinner/.test(t.result.step), 'ending a session finds the small step agreed in the conversation');
  t = await call('coach', { context: 'element:Purpose', mode: 'step' }, A);
  ok(t.result.step === '', 'and offers none when no step was named');
  await must('coach', { context: 'element:Vision', mode: 'open' }, A);
  const vsys = cl.seen[cl.seen.length - 1].body.system[1].text;
  ok(/From their recent conversations/.test(vsys) && /walk after dinner/.test(vsys) && /Never tell the person they did not say something/.test(vsys), 'Maia sees the person\'s recent words from other conversations, and never denies what they said');
  // reviews
  cl.script.push({ text: '```json\n{"summary":"Mostly congruent.","trace":[{"item":"Morning writing","element":"Key Activities","tracesTo":["Strategy"],"status":"traced","note":"core"},{"item":"Email tri' });
  t = await call('coach', { context: 'iterate', mode: 'review' }, A);
  ok(t.result && t.result.review && t.result.review.Total === '1' && /Mostly congruent/.test(t.result.review.Summary), 'a review answer that breaks off partway keeps everything that came through whole');
  const before = cl.seen.length;
  cl.script.push({ text: 'Here is my review in prose, without any JSON at all.' });
  t = await call('coach', { context: 'iterate', mode: 'review' }, A);
  ok(t.result && t.result.review && cl.seen.length === before + 2, 'an unreadable review is asked for once more, and the second answer is used');
  cl.script.push({ text: 'Prose again.' }, { text: 'And again.' });
  t = await call('coach', { context: 'iterate', mode: 'review' }, A);
  ok(t.error && /unexpected shape/.test(t.error), 'two unreadable answers in a row give a clear message');
  // a call that never answers
  const slow = createApp({ config, supabase: createSupabase({ url: config.supabaseUrl, anonKey: 'anon-key' }), ask: createClaude({ apiKey: 'test-key', model: 'm', baseUrl: base(clSrv), idleMs: 400 }) });
  const slowSrv = await listen(slow);
  cl.script.push({ hang: true });
  const sr = await fetch(base(slowSrv) + '/api/coach', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-' + A }, body: JSON.stringify({ args: { context: 'element:Vision', mode: 'open' } }) });
  const slines = (await sr.text()).trim().split('\n').map((l) => JSON.parse(l));
  ok(slines[0].t === 'saved' && slines.some((l) => l.t === 'error' && /took too long/.test(l.error)), 'when Claude never answers, the wait ends with a clear message instead of hanging');
  slowSrv.close();

  // P1–P3: decisions as a compass
  st = await must('getState');
  const dec = await must('saveDecision', { problemId: st.parked[0].ProblemID });
  st = dec.state;
  const D = dec.decisionId;
  ok(st.decisions.length === 1 && st.decisions[0].Deadline === '2027-01-20' && st.parked[0].Status === 'Revisited', 'a pressing problem opens as a decision, keeping its date');
  await must('saveDecision', { decisionId: D, options: ['Take the promotion', 'Join the nonprofit', 'Take the promotion'] });
  await must('coach', { context: 'decide:' + D, mode: 'open' });
  const dsys = cl.seen[cl.seen.length - 1].body.system[1].text;
  ok(/decision workspace/.test(dsys) && /Never recommend, rank or choose an option/.test(dsys) && /Take the promotion \/ Join the nonprofit/.test(dsys) && /aligns strategically with their Purpose/.test(dsys) && /more congruent/.test(dsys),
    'the decision workspace sets the options against the design, nudges toward Purpose and congruence, and never chooses');
  ok(/To decide by 2027-01-20/.test(dsys), 'Maia knows the date the decision is due');
  const card = (await call('coach', { context: 'decide:' + D, mode: 'card' }, A)).result;
  ok(card.card && card.card.options.length === 2 && card.card.options[1].fit[0].element === 'Purpose' && /Tuesday/.test(card.card.question), 'the decision card holds fit, tension, unknowns and an experiment for each option');
  st = await must('getState');
  ok(JSON.parse(st.decisions[0].Card).options[0].experiment && st.decisions[0].CardAt, 'the card is saved with the decision, ready to revisit');
  st = await must('updateDecision', { decisionId: D, status: 'Decided', choice: 'Join the nonprofit', reflection: 'It serves my Purpose.' });
  ok(st.decisions[0].Status === 'Decided' && st.parked[0].Status === 'Resolved' && /nonprofit/.test(st.parked[0].ResolutionNote), 'deciding records the choice and resolves the pressing problem');
  await must('coach', { context: 'checkin', mode: 'open' });
  ok(/Decisions they are weighing against the design/.test(cl.seen[cl.seen.length - 1].body.system[1].text) && /chose: Join the nonprofit/.test(cl.seen[cl.seen.length - 1].body.system[1].text), 'Maia remembers the decision elsewhere in the app');
  // the same sitting: no "welcome back"
  const sitMsgs = cl.seen[cl.seen.length - 1].body.messages;
  ok(/in the same sitting/.test(sitMsgs[sitMsgs.length - 1].content) && /do not ask about their week/.test(cl.seen[cl.seen.length - 1].body.system[1].text), 'moving around in one sitting skips the welcome and the "how was your week"');
  // ripples: Vision was revised after the elements built on it
  st = await must('getState');
  const rip = await must('coach', { context: 'element:Strategy', mode: 'open' });
  void rip;
  ok(/Since this version was saved, they revised Vision/.test(cl.seen[cl.seen.length - 1].body.system[1].text), 'an element built on a revised one is flagged for Maia to check');
  st = await must('savePrefs', { prefs: { rippleOk: 'Strategy' } });
  await must('coach', { context: 'element:Strategy', mode: 'chat', message: 'It still holds.' });
  ok(!/Since this version was saved/.test(cl.seen[cl.seen.length - 1].body.system[1].text), '"Still holds" clears the flag');
  // later areas: choose the lenses; pin what you notice
  await must('startArea', { area: 'Career' });
  st = await must('chooseLenses', { area: 'Career', keep: [5, 6, 7] });
  const careerRows = st.exploration.filter((r) => r.Area === 'Career');
  ok(careerRows.filter((r) => r.LensStatus === 'Skipped').length === 4, 'a later area can keep just the lenses that matter');
  st = await must('pinInsight', { area: 'Career', kind: 'setting', text: 'Success means a title.' });
  await must('coach', { context: 'explore:Career', mode: 'open' });
  const csys = cl.seen[cl.seen.length - 1].body.system[1].text;
  ok(/Lens 5 of 7/.test(csys) && /Setting down: "Success means a title\."/.test(csys) && /keep it light/.test(csys), 'Maia starts at the first kept lens, keeps it light, and sees what was pinned');
  // the renamed area keeps its old name's work
  const ren = await must('startArea', { area: 'The Nature of Themselves' });
  ok(ren.context === 'explore:The Nature of Self', 'an area renamed in the framework opens under its new name');
  // Inputs: quick goals and the past
  const in200 = new Date(Date.now() + 200 * 86400000).toISOString().slice(0, 10);
  st = await must('saveGoal', { quick: true, title: 'Run a half marathon', date: in200 });
  ok(st.goals.some((g) => g.Title === 'Run a half marathon' && g.Horizon === 'mid'), 'a quick goal takes its horizon from its date');
  st = await must('saveExperience', { past: true, title: 'A year teaching abroad', learned: 'I come alive helping people grow.' });
  const pastX = st.experiences.find((x) => x.Title === 'A year teaching abroad');
  ok(pastX.Status === 'Done' && pastX.CompletedOn === '' && pastX.TargetWhen === 'past', 'an experience from the past is kept without pretending it happened today');
  // settings changed at the same moment by two requests both survive
  await Promise.all([must('savePrefs', { prefs: { explore: 'k-one' } }), must('savePrefs', { prefs: { focus: 'element:Vision' } }), must('savePrefs', { prefs: { explore: 'k-two' } })]);
  const prRace = JSON.parse((await db.query(`select prefs from public.profiles where user_id = $1`, [A])).rows[0].prefs);
  ok(prRace.explored.includes('k-one') && prRace.explored.includes('k-two') && prRace.focus === 'element:Vision' && prRace.aiConsent, 'settings saved at the same moment never undo each other');

  // guards
  ok(/Unknown action/.test((await call('dropTables', {}, A)).error), 'only the app’s own actions can be called');
  let limited = null;
  for (let i = 0; i < 40 && !limited; i++) { const x = await call('coach', { context: 'checkin', mode: 'chat', message: 'Note ' + i }, A); if (x.status === 429) limited = x; }
  ok(limited && /hourly limit/.test(limited.error) && /what you wrote is kept/.test(limited.error), 'coaching calls are capped per person per hour, and the message says the words are kept');
  const badKey = createApp({ config, supabase: createSupabase({ url: config.supabaseUrl, anonKey: 'anon-key' }), ask: createClaude({ apiKey: 'wrong', model: 'm', baseUrl: base(clSrv) }) });
  const badSrv = await listen(badKey);
  const br = await fetch(base(badSrv) + '/api/coach', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-' + B }, body: JSON.stringify({ args: { context: 'explore:Career', mode: 'open' } }) });
  ok(/ANTHROPIC_API_KEY/.test(await br.text()), 'a wrong Claude key gives a clear setup message');
  const daily = createApp({ config: Object.assign({}, config, { coachPerHour: 99, coachPerDay: 2 }), supabase: createSupabase({ url: config.supabaseUrl, anonKey: 'anon-key' }), ask: createClaude({ apiKey: 'test-key', model: 'm', baseUrl: base(clSrv) }) });
  const dSrv = await listen(daily);
  const dCall = (mode) => fetch(base(dSrv) + '/api/coach', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-' + B }, body: JSON.stringify({ args: mode === 'open' ? { context: 'explore:Career', mode: 'open' } : { context: 'checkin', mode: 'chat', message: 'Hello ' + Math.random() } }) });
  for (let i = 0; i < 3; i++) await (await dCall('open')).text();
  const firstReply = await dCall('chat'); const frLines = (await firstReply.text()).trim().split('\n').map((l) => JSON.parse(l));
  const doneLine = frLines.find((l) => l.t === 'done');
  ok(firstReply.status === 200 && doneLine.usage && doneLine.usage.left === 1, "Maia's openers don't use up replies, and each reply says how many are left");
  await (await dCall('chat')).text();
  const third = await dCall('chat');
  const thirdJ = await third.json();
  ok(third.status === 429 && /today's limit/.test(thirdJ.error) && thirdJ.code === 'limit', 'coaching calls are also capped per person per day');
  await must('savePrefs', { prefs: { aiConsent: false } }, B);
  ok((await call('coach', { context: 'explore:Career', mode: 'open' }, B)).status === 403, 'withdrawing permission stops Maia until it is given again');

  console.log('server checks passed · snapshots', supa.calls.snapshots, '· upserts', supa.calls.upserts);
  [supaSrv, clSrv, appSrv, badSrv, dSrv].forEach((s) => s.close());
})().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
