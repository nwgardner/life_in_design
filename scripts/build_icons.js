// Renders assets/icon.svg into the iPhone app's icon and launch image. Run: npm run icons
// (Needs Playwright's Chromium, which the UI tests use too.)
'use strict';
const path = require('path');
const root = path.join(__dirname, '..');
const A = (f) => path.join(root, 'assets', f);
const X = (f) => path.join(root, 'ios', 'App', 'App', 'Assets.xcassets', f);
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const b = await chromium.launch();
  const svg = fs.readFileSync(A('icon.svg'), 'utf8');
  const p = await b.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 });
  await p.setContent('<html><body style="margin:0">' + svg + '</body></html>');
  await p.screenshot({ path: A('icon-1024.png'), omitBackground: false });
  // Splash: the cairn small and centered on the paper colour, safe for any crop of the square.
  const s = await b.newPage({ viewport: { width: 2732, height: 2732 }, deviceScaleFactor: 1 });
  const inner = svg.replace('<rect width="1024" height="1024" fill="url(#sky)"/>', '').replace('width="1024" height="1024"', 'width="520" height="520"');
  await s.setContent('<html><body style="margin:0;width:2732px;height:2732px;background:#F5F2EB;display:grid;place-items:center">' + inner + '</body></html>');
  await s.screenshot({ path: A('splash-2732.png') });
  await b.close();
  // App Store icons may not have transparency; screenshots are opaque, and Xcode takes the one 1024 image.
  fs.copyFileSync(A('icon-1024.png'), X('AppIcon.appiconset/AppIcon-512@2x.png'));
  for (const n of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) fs.copyFileSync(A('splash-2732.png'), X('Splash.imageset/' + n));
  fs.rmSync(A('splash-2732.png'));
  console.log('icon and launch image written into ios/App/App/Assets.xcassets');
})();
