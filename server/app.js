// The Life in Design web server: serves the app and runs one engine action per request, as the signed-in person.
'use strict';
const fs = require('fs');
const path = require('path');
const { createStore } = require('./store');

const ROOT = path.join(__dirname, '..');
const MAX_BODY = 256 * 1024;

function loadEngine() {
  const file = path.join(ROOT, 'dist', 'server', 'engine.js');
  if (!fs.existsSync(file)) throw new Error('dist/server/engine.js is missing: run npm run build first.');
  return require(file);
}

function createApp({ supabase, ask, config, engine = loadEngine(), now = Date.now }) {
  const LID = engine;
  const guide = fs.readFileSync(path.join(ROOT, 'src', 'guide.md'), 'utf8');
  const indexPath = path.join(ROOT, 'dist', 'web', 'index.html');
  const html = () => fs.readFileSync(indexPath);
  const ALLOWED = new Set(Object.keys(LID.ACTIONS).concat(['coach']));
  const supaOrigin = (() => { try { return new URL(config.supabaseUrl).origin; } catch (e) { return ''; } })();

  // Small guards for an alpha: cache sign-in checks briefly, and cap coaching calls per person per hour.
  const userCache = new Map();
  const coachCalls = new Map();
  // Maia's opening lines (when a conversation starts or resumes) don't count against the limits; they have a roomy cap of their own.
  const openCalls = new Map();
  const perHour = config.coachPerHour || 60;
  const perDay = config.coachPerDay || 200;
  const requireConsent = config.requireAiConsent !== false;
  // The iPhone and Android apps load the interface from the device and call this server from these origins.
  const appOrigins = new Set(['capacitor://localhost', 'ionic://localhost', 'https://localhost', 'http://localhost'].concat(config.extraOrigins || []));
  const pagesDir = path.join(ROOT, 'src', 'pages');

  async function authenticate(req) {
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
    if (!m) return null;
    const token = m[1].trim();
    const hit = userCache.get(token);
    if (hit && hit.until > now()) return { token, user: hit.user };
    const user = await supabase.getUser(token);
    if (!user) return null;
    userCache.set(token, { user, until: now() + 60 * 1000 });
    if (userCache.size > 5000) userCache.clear();
    return { token, user };
  }

  // Returns '' when the call may go ahead, or which limit it hit.
  function allowCoach(userId, kind) {
    const t = now(), calls = kind === 'open' ? openCalls : coachCalls;
    const list = (calls.get(userId) || []).filter((x) => t - x < 24 * 3600 * 1000);
    calls.set(userId, list);
    if (list.filter((x) => t - x < 3600 * 1000).length >= (kind === 'open' ? perHour * 2 : perHour)) return 'hour';
    if (list.length >= (kind === 'open' ? perDay * 2 : perDay)) return 'day';
    list.push(t);
    return '';
  }
  // A call that failed doesn't count against the person's limits: they shouldn't pay for our errors.
  function refundCoach(userId, kind) {
    const list = (kind === 'open' ? openCalls : coachCalls).get(userId);
    if (list && list.length) list.pop();
  }
  // Where the person stands against the hourly limit: replies left, and when the oldest one in the hour frees up.
  function usage(userId) {
    const t = now();
    const hour = (coachCalls.get(userId) || []).filter((x) => t - x < 3600 * 1000);
    const day = (coachCalls.get(userId) || []).filter((x) => t - x < 24 * 3600 * 1000);
    const left = Math.max(0, Math.min(perHour - hour.length, perDay - day.length));
    const resetAt = hour.length ? new Date(Math.min.apply(null, hour) + 3600 * 1000).toISOString() : '';
    return { left, perHour, resetAt };
  }
  // How long each kind of turn may be. A reply that reaches the limit is continued (up to twice) rather than cut off.
  const BUDGET = { chat: 1400, open: 1400, draft: 1800, review: 8000, step: 200, card: 3000 };
  // Ask Claude, continuing a reply that ran out of room. Resolves to { text, cut } where cut means it still didn't finish.
  async function askWhole(prepared, mode, onWhole) {
    let messages = prepared.messages, text = '', cut = false;
    for (let round = 0; round < 3; round++) {
      const before = text;
      const r = await ask({
        guide, context: prepared.system, messages, maxTokens: BUDGET[mode] || 1400,
        onText: onWhole ? (delta, whole) => onWhole(before + whole) : null
      });
      text = before + r.raw;
      cut = r.stop === 'max_tokens';
      if (!cut || mode === 'step') break;
      messages = prepared.messages.concat([
        { role: 'assistant', content: text },
        { role: 'user', content: '[note] Your last message was cut off because it ran out of room. Continue it from exactly where it stopped, mid-sentence if need be. Do not repeat anything or add a preamble.' }
      ]);
    }
    return { text: text.trim(), cut };
  }

  // Errors the engine raises are about what the person asked for (a locked element, a missing field): 400s.
  function run(fn) {
    try { return fn(); } catch (e) { if (!e.status) e.status = 400; throw e; }
  }

  // Settings live in one JSON value. Two requests that change different settings at once must not undo each other,
  // so only what this request changed is sent, and the database merges it into the latest saved copy.
  function prefsPatch(before, after) {
    const a = LID.parseJSON(before, {}) || {}, b = LID.parseJSON(after, {}) || {}, out = {};
    for (const k of Object.keys(b)) {
      if (JSON.stringify(a[k]) === JSON.stringify(b[k])) continue;
      const was = a[k], v = b[k];
      if (Array.isArray(v) && Array.isArray(was)) out[k] = v.filter((x) => !was.some((y) => JSON.stringify(y) === JSON.stringify(x)));
      else if (v && typeof v === 'object' && !Array.isArray(v) && was && typeof was === 'object' && !Array.isArray(was)) {
        out[k] = {};
        for (const sk of Object.keys(v)) if (JSON.stringify(was[sk]) !== JSON.stringify(v[sk])) out[k][sk] = v[sk];
      } else out[k] = v;
    }
    return out;
  }
  async function flush(token, store) {
    const changes = store.takeChanges();
    if (changes.Users && supabase.mergePrefs) {
      for (const ch of changes.Users) {
        if (!ch.cols || !ch.cols.has('Prefs')) continue;
        const patch = prefsPatch(store.original('Users', ch.row), ch.row.Prefs);
        if (Object.keys(patch).length) await supabase.mergePrefs(token, patch);
        store.remember('Users', ch.row);
        ch.cols.delete('Prefs');
      }
      changes.Users = changes.Users.filter((ch) => !ch.cols || ch.cols.size);
      if (!changes.Users.length) delete changes.Users;
    }
    for (const sheet of Object.keys(changes)) {
      // One save per shape: new rows whole, changed rows with just the columns that changed.
      const groups = new Map();
      for (const { row, cols } of changes[sheet]) {
        const key = cols ? Array.from(cols).sort().join(',') : '*';
        if (!groups.has(key)) groups.set(key, { cols: cols ? Array.from(cols).sort() : null, rows: [] });
        groups.get(key).rows.push(row);
      }
      for (const g of groups.values()) await supabase.upsert(token, sheet, g.rows, g.cols);
    }
  }

  function cors(req, res) {
    const origin = req.headers.origin;
    if (!origin || !appOrigins.has(origin)) return false;
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
    return true;
  }

  // Privacy policy, terms and support: short pages the app stores link to.
  function page(res, name) {
    const file = path.join(pagesDir, name + '.html');
    if (!fs.existsSync(file)) return send(res, 404, { error: 'Not found.' });
    const email = config.supportEmail ? '<a href="mailto:' + config.supportEmail + '">' + config.supportEmail + '</a>' : 'the support address listed on our App Store page';
    const body = fs.readFileSync(file, 'utf8');
    const title = (/<h1>([^<]+)<\/h1>/.exec(body) || [])[1] || 'Life in Design';
    const html = fs.readFileSync(path.join(pagesDir, '_layout.html'), 'utf8').replace('{{TITLE}}', title).replace('{{BODY}}', () => body)
      .replace(/\{\{SUPPORT_EMAIL\}\}/g, email).replace(/\{\{UPDATED\}\}/g, config.policyDate || '2026-12-26');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'"
    });
    return res.end(html);
  }

  function send(res, status, body, headers) {
    res.writeHead(status, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers || {}));
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  }

  function readJson(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) { reject(Object.assign(new Error('That is more text than the app accepts at once.'), { status: 413 })); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => {
        try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
        catch (e) { reject(Object.assign(new Error('The request was not valid JSON.'), { status: 400 })); }
      });
      req.on('error', reject);
    });
  }

  async function handleApi(req, res, action) {
    if (!ALLOWED.has(action)) return send(res, 404, { error: 'Unknown action.' });
    const auth = await authenticate(req);
    if (!auth) return send(res, 401, { error: 'Please sign in again.' });
    const body = await readJson(req);
    const args = Object.assign({}, body.args || {});
    // The person is always the signed-in account, whatever the browser sends.
    delete args.newUserId;
    args.userId = auth.user.id;

    // Messages are loaded for one conversation only; startArea names its conversation by the area.
    const msgContext = args.context || (action === 'startArea' && args.area ? 'explore:' + String(args.area).trim() : '');
    const snapshot = await supabase.snapshot(auth.token, msgContext);
    const store = createStore(snapshot);

    if (action === 'createUser') {
      if (store.rows('Users').length) return send(res, 409, { error: 'You already have a design.' });
      args.newUserId = auth.user.id;
      args.email = auth.user.email;
    }

    // A brand-new account has no design yet: say so plainly rather than as an error.
    if (action === 'getState' && !store.rows('Users').length) return send(res, 200, { result: { noDesign: true } });

    if (action !== 'coach') {
      const result = run(() => LID.ACTIONS[action](store, args));
      await flush(auth.token, store);
      return send(res, 200, { result: JSON.parse(JSON.stringify(result === undefined ? null : result)) });
    }

    // Maia's replies are written by an outside AI provider, so nothing goes to it before the person agrees.
    if (requireConsent && !LID.getPrefs(store.rows('Users')[0]).aiConsent) {
      return send(res, 403, { error: 'Maia needs your permission before your words are sent to the AI that writes its replies.', code: 'ai_consent' });
    }
    const mode = args.mode || 'chat';
    // Finding the small step already agreed in the conversation is the app's own housekeeping: it doesn't count.
    // Maia's openers have their own roomy cap, so moving around the app never uses up the person's replies.
    const kind = mode === 'open' ? 'open' : 'reply';
    const counted = mode !== 'step';
    const limit = counted ? allowCoach(auth.user.id, kind) : '';
    if (limit) {
      const u = usage(auth.user.id);
      return send(res, 429, { error: limit === 'hour'
        ? "You've reached the hourly limit for coaching. Take a breath; what you wrote is kept so you can send it then. Saving, editing your design and small steps all still work."
        : "You've reached today's limit for coaching. Let today's reflections settle; what you wrote is kept, and Maia will be here tomorrow.", code: 'limit', resetAt: limit === 'hour' ? u.resetAt : '' });
    }
    let prepared;
    try {
      prepared = run(() => LID.coachPrepare(store, args));
      await flush(auth.token, store);
    } catch (e) {
      if (counted) refundCoach(auth.user.id, kind);
      throw e;
    }
    // From here on the person's message is saved; the stream tells the app so.
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    const line = (o) => { try { res.write(JSON.stringify(o) + '\n'); } catch (e) { /* the person left */ } };
    line({ t: 'saved' });
    const streamed = mode === 'chat' || mode === 'open';
    // Turns that aren't shown word by word (drafts, reviews) still send a heartbeat, so nothing in between gives up on them.
    const beat = streamed ? null : setInterval(() => line({ t: 'wait' }), 8000);
    try {
      let result;
      for (let attempt = 0; ; attempt++) {
        const r = await askWhole(prepared, mode, streamed ? (whole) => line({ t: 'text', text: whole }) : null);
        try {
          result = run(() => LID.coachRecord(store, args, prepared, r.text, { cut: r.cut }));
          break;
        } catch (e) {
          // A review or decision card whose answer couldn't be read is asked for once more before giving up.
          if ((mode !== 'review' && mode !== 'card') || attempt >= 1) throw e;
        }
      }
      await flush(auth.token, store);
      line({ t: 'done', result: JSON.parse(JSON.stringify(result)), usage: usage(auth.user.id) });
    } catch (e) {
      if (counted) refundCoach(auth.user.id, kind);
      if (e.status >= 500 && !e.partial) console.error(new Date().toISOString(), 'coach', mode, e.message);
      line({ t: 'error', error: e.message || 'Maia could not answer just now.' });
    } finally {
      if (beat) clearInterval(beat);
    }
    res.end();
  }

  return async function handler(req, res) {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (req.method === 'GET' && url.pathname === '/healthz') return send(res, 200, { ok: true });
      if (req.method === 'GET' && url.pathname === '/config.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end('window.LID_CONFIG = ' + JSON.stringify({ supabaseUrl: config.supabaseUrl || '', supabaseAnonKey: config.supabaseAnonKey || '', otpLength: config.otpLength || 8, otpMinutes: config.otpMinutes || 60 }) + ';\n');
      }
      if (req.method === 'GET' && (url.pathname === '/favicon.svg' || url.pathname === '/favicon.ico')) {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' });
        return res.end(fs.readFileSync(path.join(ROOT, 'assets', 'icon.svg')));
      }
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'same-origin',
          'Content-Security-Policy': [
            "default-src 'self'",
            "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
            "font-src https://fonts.gstatic.com",
            "img-src 'self' data:",
            "connect-src 'self' " + supaOrigin,
            "frame-ancestors 'none'",
            "base-uri 'none'",
            "form-action 'self'"
          ].join('; ')
        });
        return res.end(html());
      }
      if (req.method === 'GET' && /^\/(privacy|terms|support)\/?$/.test(url.pathname)) return page(res, url.pathname.replace(/\//g, ''));
      const m = /^\/api\/([A-Za-z]+)$/.exec(url.pathname);
      if (m) cors(req, res);
      if (m && req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
      if (m && req.method === 'POST') return await handleApi(req, res, m[1]);
      return send(res, 404, { error: 'Not found.' });
    } catch (e) {
      const status = e.status || 500;
      if (status >= 500) console.error(new Date().toISOString(), req.method, url.pathname, e.message);
      if (res.headersSent) { try { res.end(); } catch (x) { /* closed */ } return; }
      return send(res, status, { error: status >= 500 && !e.status ? 'Something went wrong on our side. Try again in a moment.' : e.message });
    }
  };
}

module.exports = { createApp };
