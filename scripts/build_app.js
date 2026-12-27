// Builds the interface for the iPhone (and later Android) app into dist/app, for Capacitor to copy into Xcode.
// Usage: npm run build:app          (talks to https://maia.am)
//        LID_API_BASE=https://life-in-design.onrender.com npm run build:app   (another server)
// The app loads the same page as the website, from the device, and calls the server at LID_API_BASE.
// Its public Supabase settings come from that server's /config.js (or LID_SUPABASE_URL and LID_SUPABASE_ANON_KEY),
// so nothing secret, and nothing that changes per server, is ever written into the repo.
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'dist', 'app');
const API = (process.env.LID_API_BASE || 'https://maia.am').replace(/\/+$/, '');
if (!/^https:\/\/[^/]+$/.test(API)) throw new Error('LID_API_BASE must be an https:// address with no path, like https://app.example.com');

async function publicConfig() {
  if (process.env.LID_SUPABASE_URL && process.env.LID_SUPABASE_ANON_KEY) {
    return { supabaseUrl: process.env.LID_SUPABASE_URL, supabaseAnonKey: process.env.LID_SUPABASE_ANON_KEY };
  }
  const res = await fetch(API + '/config.js');
  if (!res.ok) throw new Error('Could not read ' + API + '/config.js (' + res.status + '). Is the server awake?');
  const m = /window\.LID_CONFIG\s*=\s*(\{.*\})\s*;/.exec(await res.text());
  const cfg = m && JSON.parse(m[1]);
  if (!cfg || !cfg.supabaseUrl || !cfg.supabaseAnonKey) throw new Error(API + ' has no Supabase settings yet: add them in Render first.');
  if (/^sb_secret_|service_role/.test(cfg.supabaseAnonKey)) throw new Error('That is a secret Supabase key. The app must only ever carry the publishable one.');
  return { supabaseUrl: cfg.supabaseUrl, supabaseAnonKey: cfg.supabaseAnonKey };
}

(async () => {
  const webFile = path.join(root, 'dist', 'web', 'index.html');
  if (!fs.existsSync(webFile)) throw new Error('Run npm run build first.');
  let html = fs.readFileSync(webFile, 'utf8');
  const cfg = await publicConfig();

  const swap = (from, to) => { if (!html.includes(from)) throw new Error('Expected to find: ' + from.slice(0, 60)); html = html.replace(from, () => to); };
  swap('<script src="/config.js"></script>',
    '<script>window.LID_CONFIG = ' + JSON.stringify(cfg) + ';\nwindow.LID_API_BASE = ' + JSON.stringify(API) + ';</script>' +
    '<script src="capacitor.js"></script>');
  // The sign-in library ships inside the app instead of loading from a CDN.
  html = html.replace(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@[^"]+"[^>]*><\/script>/, '<script src="supabase.js"></script>');
  if (/cdn\.jsdelivr/.test(html)) throw new Error('The app page still loads the sign-in library from the web.');
  if (/Watts/.test(html)) throw new Error('App bundle must not contain the voice note.');

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'index.html'), html);
  fs.copyFileSync(require.resolve('@supabase/supabase-js/dist/umd/supabase.js'), path.join(out, 'supabase.js'));
  fs.copyFileSync(path.join(root, 'node_modules', '@capacitor', 'core', 'dist', 'capacitor.js'), path.join(out, 'capacitor.js'));
  console.log('dist/app ready · server ' + API + ' · ' + Math.round(html.length / 1024) + ' KB');
})().catch((e) => { console.error(e.message); process.exit(1); });
