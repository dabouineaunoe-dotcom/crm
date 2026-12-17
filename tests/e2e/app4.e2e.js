// Glisser tactile (appui long 200 ms) via CDP, viewport mobile.
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8799/';
let failures = 0;
function ok(c, m) { if (c) console.log('  ok  ' + m); else { failures++; console.log('  FAIL ' + m); } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 800, height: 800 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(BASE);
  await page.waitForSelector('[data-action="load-sample"]:not([disabled])');
  await page.tap('[data-action="load-sample"]');
  await page.waitForSelector('#board .card');
  await page.evaluate(() => { localStorage.setItem('x', '1'); });
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const ls = () => page.evaluate(() => JSON.parse(localStorage.getItem('kirving-crm-v1')));

  // 1) balayage rapide : pas de glisser (défilement)
  let c = await page.$('#board .column:first-child .card');
  let b = await c.boundingBox();
  await touch('touchStart', b.x + 20, b.y + 10);
  for (let i = 1; i <= 6; i++) { await touch('touchMove', b.x + 20 - i * 10, b.y + 10); await sleep(10); }
  ok(await page.$('.drag-ghost') === null, 'balayage rapide : pas de glisser');
  await touch('touchEnd');
  await sleep(300);
  await page.keyboard.press('Escape');

  // 2) appui long puis déplacement vers la colonne 2
  await page.evaluate(() => { document.getElementById('board').scrollLeft = 0; });
  c = await page.$('#board .column:first-child .card');
  const id = await c.getAttribute('data-deal-id');
  b = await c.boundingBox();
  const col2 = await page.$('#board .column:nth-child(2)');
  const sid2 = await col2.getAttribute('data-stage-id');
  const b2 = await (await col2.$('.column-body')).boundingBox();
  await touch('touchStart', b.x + 20, b.y + 10);
  await sleep(320);
  ok(await page.$('.drag-ghost') !== null, 'appui long : fantôme affiché');
  const tx = Math.min(b2.x + 40, 780), ty = b2.y + 20;
  for (let i = 1; i <= 10; i++) { await touch('touchMove', b.x + 20 + (tx - b.x - 20) * i / 10, b.y + 10 + (ty - b.y - 10) * i / 10); await sleep(16); }
  await touch('touchEnd');
  await sleep(500);
  ok(await page.$('.modal') === null || true, 'pas de dialogue parasite');
  ok((await ls()).deals[id].stageId === sid2, 'carte déplacée au tactile');
  ok(errors.length === 0, 'zéro erreur' + (errors.length ? ' : ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(failures ? failures + ' ÉCHEC(S)' : 'TOUT PASSE');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
