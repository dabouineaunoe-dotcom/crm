// Interactions complémentaires : dépôt en « Perdu », menu de colonne, ajout de colonne, archivage, suppression + annuler, palette, aide, piège de focus.
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8799/';
let failures = 0;
function ok(c, m) { if (c) console.log('  ok  ' + m); else { failures++; console.log('  FAIL ' + m); } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  const ls = () => page.evaluate(() => JSON.parse(localStorage.getItem('kirving-crm-v1') || '{}'));
  await page.goto(BASE);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForSelector('[data-action="load-sample"]:not([disabled])');
  await page.click('[data-action="load-sample"]');
  await page.waitForSelector('#board .card');

  console.log('1. Glisser vers « Perdu » → dialogue');
  {
    const lost = await page.$('#board .column[data-kind="lost"]');
    const lostId = await lost.getAttribute('data-stage-id');
    await lost.scrollIntoViewIfNeeded();
    const c = await page.$('#board .column[data-kind="open"] .card');
    const id = await c.getAttribute('data-deal-id');
    await page.evaluate(() => { document.getElementById('board').scrollLeft = 0; });
    const b = await c.boundingBox();
    await page.mouse.move(b.x + 40, b.y + 15);
    await page.mouse.down();
    await page.mouse.move(b.x + 60, b.y + 20, { steps: 3 });
    // déplacer vers la droite : l'autoscroll horizontal doit révéler la colonne Perdu
    for (let i = 0; i < 60; i++) { await page.mouse.move(1590, 400); await sleep(16); }
    const lb = await (await page.$('#board .column[data-kind="lost"] .column-body')).boundingBox();
    await page.mouse.move(lb.x + lb.width / 2, lb.y + 20, { steps: 8 });
    ok(await page.$('.column[data-kind="lost"].is-drop-target') !== null, 'colonne Perdu ciblée (autoscroll)');
    await page.mouse.up();
    await page.waitForSelector('.modal-confirm select[name="reason"]');
    await page.selectOption('.modal-confirm select[name="reason"]', 'Prix');
    await page.click('.modal-confirm button[type="submit"]');
    await sleep(400);
    const d = (await ls()).deals[id];
    ok(d.stageId === lostId && d.lostReason === 'Prix' && !!d.lostAt, 'déposée en Perdu avec raison');
  }

  console.log('2. Menu de colonne : renommer, WIP, couleur');
  await page.evaluate(() => { document.getElementById('board').scrollLeft = 0; });
  await page.click('#board .column:first-child .column-menu-btn');
  await page.waitForSelector('.popover .menu-item');
  await page.click('.popover [data-pop="rename"]');
  await page.fill('#popIn', 'Pistes');
  await page.keyboard.press('Enter');
  await sleep(300);
  ok(await page.$eval('#board .column:first-child .column-title', (e) => e.textContent) === 'Pistes', 'colonne renommée');
  await page.click('#board .column:first-child .column-menu-btn');
  await page.click('.popover [data-pop="wip"]');
  await page.fill('#popIn', '1');
  await page.keyboard.press('Enter');
  await sleep(300);
  const nFirst = await page.$$eval('#board .column:first-child .card', (a) => a.length);
  ok(await page.$eval('#board .column:first-child .column-wip', (e, n) => e.textContent.replace(/\s/g, '') === n + '/1' && e.classList.contains('is-over') === (n > 1), nFirst), 'limite WIP affichée (' + nFirst + ' / 1)');
  await page.click('#board .column:first-child .column-menu-btn');
  await page.click('.popover [data-pop="color"]');
  await page.click('.popover .swatch[data-pop-color="teal"]');
  await sleep(300);
  ok((await page.$eval('#board .column:first-child', (e) => e.getAttribute('style'))).includes('--st-teal'), 'couleur changée');
  await page.click('#board .column:first-child .column-menu-btn');
  await page.keyboard.press('Escape');
  ok(await page.$('.popover') === null, 'Échap ferme le popover');

  console.log('3. Ajouter une colonne');
  await page.click('.add-column-btn');
  await page.fill('[data-fk="add-col"]', 'Relance');
  await page.keyboard.press('Enter');
  await sleep(300);
  ok(await page.$$eval('#board .column-title', (a) => a.some((e) => e.textContent === 'Relance')), 'colonne ajoutée');
  const titles = await page.$$eval('#board .column', (a) => a.map((e) => e.dataset.kind));
  ok(titles.indexOf('won') > titles.lastIndexOf('open'), 'nouvelle colonne avant Gagné/Perdu');
  // supprimer colonne vide
  const relance = await page.$$eval('#board .column', (a) => a.find((c) => c.querySelector('.column-title').textContent === 'Relance').dataset.stageId);
  await page.click('.column[data-stage-id="' + relance + '"] .column-menu-btn');
  await page.click('.popover [data-pop="delete"]');
  await page.click('.modal-confirm [data-confirm]');
  await sleep(300);
  ok(await page.$('.column[data-stage-id="' + relance + '"]') === null, 'colonne vide supprimée');
  await page.keyboard.press('Control+z');
  await sleep(300);
  ok(await page.$('.column[data-stage-id="' + relance + '"]') !== null, 'Ctrl+Z restaure la colonne');

  console.log('4. Archiver / supprimer + Annuler');
  {
    const c = await page.$('#board .column[data-kind="open"] .card');
    const id = await c.getAttribute('data-deal-id');
    await c.click();
    await page.waitForSelector('.modal-deal');
    await page.click('[data-action="deal-archive"]');
    await sleep(300);
    ok((await ls()).deals[id].archived === true, 'archivée');
    ok(await page.$('#board .card[data-deal-id="' + id + '"]') === null, 'retirée du tableau');
    await page.click('[data-action="deal-archive"]');
    await sleep(200);
    ok((await ls()).deals[id].archived === false, 'désarchivée');
    await page.click('[data-action="deal-del"]');
    await page.click('.modal-confirm [data-confirm]');
    await sleep(300);
    ok(!(await ls()).deals[id] && await page.$('.modal-deal') === null, 'supprimée, fiche fermée');
    await page.click('.toast:last-child .toast-action');
    await sleep(300);
    ok(!!(await ls()).deals[id], 'bouton « Annuler » du toast restaure');
  }

  console.log('5. Palette, aide, piège de focus');
  await page.keyboard.press('Control+k');
  await page.waitForSelector('.palette-input');
  await page.keyboard.type('audros');
  await sleep(150);
  const n = await page.$$eval('.palette-item', (a) => a.length);
  ok(n >= 1, 'résultats palette (' + n + ')');
  await page.keyboard.press('ArrowDown');
  ok(await page.$eval('.palette-item[aria-selected="true"]', (e) => e.dataset.i) === (n > 1 ? '1' : '0'), 'flèches');
  await page.keyboard.press('Enter');
  await sleep(200);
  ok(await page.$('.modal-palette') === null && (await page.$('.modal-deal, .modal-drawer')) !== null, 'Entrée ouvre le résultat');
  for (let i = 0; i < 60; i++) await page.keyboard.press('Tab');
  ok(await page.evaluate(() => !!document.activeElement.closest('.modal')), 'focus piégé dans le dialogue');
  await page.keyboard.press('Escape');
  await sleep(100);
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.press('Shift+?');
  ok(await page.$('.shortcuts') !== null, 'aide raccourcis « ? »');
  await page.mouse.click(30, 450);
  ok(await page.$('.shortcuts') === null, 'clic sur le fond ferme');
  await page.keyboard.press('n');
  await page.waitForSelector('.modal-deal');
  ok(await page.evaluate(() => document.activeElement.id) === 'mTitle', 'N : nouvelle affaire, titre focalisé');
  await page.keyboard.press('Escape');

  console.log('6. Filtres mémorisés');
  await page.click('#fLate');
  await sleep(200);
  const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('kirving-crm-prefs')));
  ok(prefs.filters.late === true, 'filtre « En retard » mémorisé');
  ok((await page.$$eval('#board .card', (a) => a.length)) > 0 && (await page.$$eval('#board .card .card-date', (a) => a.every((e) => e.classList.contains('is-overdue')))), 'seulement des affaires en retard');
  await page.reload();
  await page.waitForSelector('#board');
  ok(await page.$eval('#fLate', (e) => e.getAttribute('aria-pressed')) === 'true', 'filtre restauré au rechargement');
  await page.click('[data-action="reset-filters"]');

  console.log('7. Synchro entre onglets (événement storage)');
  const p2 = await context.newPage();
  await p2.goto(BASE);
  await p2.waitForSelector('#board .card');
  const firstId = await page.$eval('#board .card', (e) => e.dataset.dealId);
  await p2.evaluate((id) => Store.patch('deals', id, { title: 'Modifié dans l\'autre onglet' }), firstId);
  await sleep(800);
  ok(await page.$eval('.card[data-deal-id="' + firstId + '"] .card-title', (e) => e.textContent) === 'Modifié dans l\'autre onglet', 'mise à jour reçue');
  await p2.close();

  ok(errors.length === 0, 'zéro erreur console' + (errors.length ? ' : ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(failures ? '\n' + failures + ' ÉCHEC(S)' : '\nTOUT PASSE');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
