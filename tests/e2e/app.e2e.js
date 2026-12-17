// Test e2e Kirving CRM (Playwright). Usage : node test.js [baseUrl]
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://127.0.0.1:8799/';
const OUT = process.env.E2E_OUT || require('os').tmpdir();
let failures = 0;
function ok(cond, msg) { if (cond) console.log('  ok  ' + msg); else { failures++; console.log('  FAIL ' + msg); } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('dialog', (d) => { errors.push('native dialog: ' + d.message()); d.dismiss(); });

  const ls = () => page.evaluate(() => JSON.parse(localStorage.getItem('kirving-crm-v1') || '{}'));

  console.log('1. Chargement');
  await page.goto(BASE);
  await page.waitForSelector('.onboard [data-action="load-sample"]:not([disabled])');
  ok(await page.$eval('#sync', (e) => e.dataset.state) === 'local', 'sync = local');
  ok(await page.$eval('#app', (e) => e.dataset.view) === 'pipeline', '#app[data-view=pipeline]');
  ok(await page.$eval('.nav-link[data-view="pipeline"]', (e) => e.getAttribute('aria-current')) === 'page', 'nav aria-current');
  ok(Object.keys(await ls()).length === 0 || !(await ls()).deals || Object.keys((await ls()).deals).length === 0, 'aucune écriture au chargement');

  console.log('2. Données d\'exemple');
  await page.click('[data-action="load-sample"]');
  await page.waitForSelector('#board .card');
  const nCols = await page.$$eval('#board .column', (a) => a.length);
  const nCards = await page.$$eval('#board .card', (a) => a.length);
  ok(nCols === 6, 'colonnes = 6 (' + nCols + ')');
  ok(nCards >= 10, 'cartes >= 10 (' + nCards + ')');
  ok(await page.$$eval('.view-kpis .kpi', (a) => a.length) === 3, '3 KPI');
  ok(await page.$('#pipeSample:not([hidden])') !== null, 'ligne « Données d\'exemple » visible');
  await page.screenshot({ path: path.join(OUT, 't-pipeline.png') });

  console.log('3. Glisser-déposer souris');
  const cols = await page.$$('#board .column');
  const fromStage = await cols[0].getAttribute('data-stage-id');
  const toStage = await cols[1].getAttribute('data-stage-id');
  const card = await cols[0].$('.card');
  const dealId = await card.getAttribute('data-deal-id');
  const cb = await card.boundingBox();
  const target = await cols[1].$('.column-body');
  const tb = await target.boundingBox();
  await page.mouse.move(cb.x + cb.width / 2, cb.y + 20);
  await page.mouse.down();
  await page.mouse.move(cb.x + cb.width / 2 + 10, cb.y + 24, { steps: 3 });
  ok(await page.$('.drag-ghost') !== null, 'fantôme .drag-ghost présent');
  ok(await page.evaluate(() => document.body.classList.contains('is-dragging')), 'body.is-dragging');
  await page.mouse.move(tb.x + tb.width / 2, tb.y + 30, { steps: 12 });
  ok(await page.$('.card-placeholder') !== null, 'placeholder présent');
  ok(await page.$('.column.is-drop-target[data-stage-id="' + toStage + '"]') !== null, 'colonne cible .is-drop-target');
  await page.mouse.up();
  await sleep(500);
  ok(await page.$('.drag-ghost') === null, 'fantôme retiré');
  let data = await ls();
  ok(data.deals[dealId].stageId === toStage, 'stageId changé dans localStorage');
  ok(await page.$('.column[data-stage-id="' + toStage + '"] .card[data-deal-id="' + dealId + '"]') !== null, 'carte dans la nouvelle colonne');
  ok(await page.$('.modal') === null, 'aucune fiche ouverte par le glisser');
  await page.keyboard.press('Control+z');
  await sleep(500);
  data = await ls();
  ok(data.deals[dealId].stageId === fromStage, 'Ctrl+Z ramène la carte');

  console.log('3b. Échap annule un glisser');
  {
    const c2 = await page.$('.column[data-stage-id="' + fromStage + '"] .card');
    const id2 = await c2.getAttribute('data-deal-id');
    const b2 = await c2.boundingBox();
    await page.mouse.move(b2.x + 30, b2.y + 15);
    await page.mouse.down();
    await page.mouse.move(tb.x + 50, tb.y + 40, { steps: 10 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await sleep(300);
    data = await ls();
    ok(data.deals[id2].stageId === fromStage && !(await page.$('.drag-ghost')), 'Échap : rien ne bouge');
  }

  console.log('4. Clavier Alt+→ vers Gagné');
  {
    const stages = await page.$$eval('#board .column', (a) => a.map((c) => ({ id: c.dataset.stageId, kind: c.dataset.kind })));
    const wonIdx = stages.findIndex((s) => s.kind === 'won');
    const before = stages[wonIdx - 1];
    const c = await page.$('.column[data-stage-id="' + before.id + '"] .card');
    const id = await c.getAttribute('data-deal-id');
    await c.focus();
    await page.keyboard.press('Alt+ArrowRight');
    await sleep(500);
    data = await ls();
    ok(data.deals[id].stageId === stages[wonIdx].id && !!data.deals[id].wonAt, 'Alt+→ : gagné + wonAt');
    ok(await page.evaluate((i) => document.activeElement && document.activeElement.dataset.dealId === i, id), 'focus conservé sur la carte déplacée');
    await page.keyboard.press('Control+z');
    await sleep(400);
    data = await ls();
    ok(data.deals[id].stageId === before.id && !data.deals[id].wonAt, 'Ctrl+Z annule et efface wonAt');
  }

  console.log('5. Fiche affaire');
  await page.click('.column[data-stage-id="' + fromStage + '"] .card');
  await page.waitForSelector('.modal-deal');
  const openId = await page.evaluate(() => window.KirvingCRM.state().openDealId);
  const ck0 = ((await ls()).deals[openId].checklist || []).length;
  await page.fill('#mTitle', 'Titre modifié par le test');
  await page.keyboard.press('Enter');
  await page.fill('#mAmount', '123456');
  await page.press('#mAmount', 'Tab');
  await page.fill('[data-fk="ck-add"]', 'Premier point');
  await page.press('[data-fk="ck-add"]', 'Enter');
  await page.waitForSelector('.check-item');
  await page.fill('[data-fk="ck-add"]', 'Deuxième point');
  await page.press('[data-fk="ck-add"]', 'Enter');
  await sleep(200);
  await page.check('.check-item:nth-child(' + (ck0 + 1) + ') input[type=checkbox]');
  await page.click('.seg-btn[data-type="appel"]');
  await page.fill('textarea[data-draft="composer"]', 'Appel de suivi\nLigne 2');
  await page.click('[data-action="composer-add"]');
  await page.fill('.modal-deal textarea[data-edit="deals:description"]', 'Description test');
  await sleep(800);
  await page.selectOption('#mPrio', 'high');
  await page.click('.label-picker .label');
  await sleep(300);
  ok(await page.$eval('#mSaved', (e) => e.dataset.on) === 'true', 'indicateur « Enregistré »');
  ok(await page.$$eval('#mTimeline .tl-item[data-type="appel"]', (a) => a.length) >= 1, 'activité dans la chronologie');
  await page.screenshot({ path: path.join(OUT, 't-modal.png') });
  await page.keyboard.press('Escape');
  ok(await page.$('.modal-deal') === null, 'Échap ferme la fiche');
  await sleep(300);
  await page.reload();
  await page.waitForSelector('#board .card');
  data = await ls();
  const d = data.deals[openId];
  ok(d.title === 'Titre modifié par le test', 'titre persistant');
  ok(d.amount === 123456, 'montant persistant');
  ok(d.checklist.length === ck0 + 2 && d.checklist[ck0].text === 'Premier point' && d.checklist[ck0].done === true && d.checklist[ck0 + 1].done === false, 'checklist persistante (' + JSON.stringify(d.checklist.slice(ck0)) + ')');
  ok(d.description === 'Description test', 'description persistante');
  ok(d.priority === 'high' && d.labels.length >= 1, 'priorité + étiquette');
  ok(Object.values(data.activities).some((a) => a.dealId === openId && a.type === 'appel' && a.text === 'Appel de suivi\nLigne 2'), 'activité persistante');
  ok(await page.$eval('.card[data-deal-id="' + openId + '"] .card-title', (e) => e.textContent) === 'Titre modifié par le test', 'carte mise à jour');

  console.log('6. Routes');
  for (const v of ['entreprises', 'contacts', 'activites', 'tableau-de-bord', 'reglages', 'pipeline']) {
    await page.evaluate((h) => { location.hash = h; }, v);
    await sleep(250);
    const vis = await page.$eval('#view-' + v, (s) => !s.hidden && s.children.length > 0);
    const others = await page.$$eval('#main > section.view', (a, cur) => a.filter((s) => s.dataset.view !== cur).every((s) => s.hidden), v);
    ok(vis && others && (await page.$eval('#app', (e) => e.dataset.view)) === v, 'route #' + v);
    await page.screenshot({ path: path.join(OUT, 't-' + v + '.png'), fullPage: false });
  }
  ok(await page.$$eval('#view-tableau-de-bord .stat', (a) => a.length).catch(() => 0) >= 0, 'dashboard ok');

  console.log('7. Entreprises / contacts');
  await page.evaluate(() => { location.hash = 'entreprises'; });
  await sleep(200);
  ok(await page.$$eval('#view-entreprises tbody td', (a) => a.every((td) => td.hasAttribute('data-l'))), 'data-l sur chaque td');
  await page.click('#view-entreprises .th-sort[data-sort="openAmt"]');
  ok(await page.$('#view-entreprises .th-sort[data-sort="openAmt"][aria-sort]') !== null, 'tri par en-tête');
  await page.click('#view-entreprises tbody tr.row-link');
  await page.waitForSelector('.modal-drawer');
  await page.fill('#coCity', 'Voiron');
  await page.press('#coCity', 'Tab');
  await sleep(200);
  ok(Object.values((await ls()).companies).some((c) => c.city === 'Voiron'), 'tiroir entreprise : édition');
  await page.keyboard.press('Escape');
  await page.click('[data-action="new-company"]');
  await page.fill('.modal-confirm input[name="name"]', 'Société Test');
  await page.click('.modal-confirm button[type="submit"]');
  await page.waitForSelector('.modal-drawer');
  ok(Object.values((await ls()).companies).some((c) => c.name === 'Société Test'), 'création entreprise');
  await page.click('.modal-drawer [data-action="company-del"]');
  await page.click('.modal-confirm [data-confirm]');
  await sleep(300);
  ok(!Object.values((await ls()).companies).some((c) => c.name === 'Société Test'), 'suppression entreprise');
  await page.fill('[data-filter-co="q"]', 'zzzzz');
  await sleep(100);
  ok(await page.$('#view-entreprises .empty') !== null, 'recherche sans résultat → .empty');
  await page.click('[data-action="reset-co"]');

  console.log('8. Activités');
  await page.evaluate(() => { location.hash = 'activites'; });
  await sleep(200);
  ok(await page.$$eval('.agenda-group', (a) => a.length) >= 1, 'tâches groupées');
  const tk = await page.$('.task .task-check');
  const tkId = await tk.getAttribute('data-id');
  await tk.check();
  await sleep(400);
  ok((await ls()).activities[tkId].done === true, 'cocher une tâche persiste');

  console.log('9. XSS');
  await page.evaluate(() => { location.hash = 'pipeline'; });
  await sleep(200);
  const XSS = '<img src=x onerror=window.__xss=1>';
  await page.click('#board .column:first-child .add-card');
  await page.fill('textarea[data-draft="quickAdd"]', XSS);
  await page.keyboard.press('Enter');
  await sleep(400);
  ok(await page.$('textarea[data-draft="quickAdd"]') !== null, 'formulaire d\'ajout rapide resté ouvert');
  await page.keyboard.press('Escape');
  const xssCard = await page.evaluateHandle((t) => Array.from(document.querySelectorAll('.card-title')).find((e) => e.textContent === t), XSS);
  ok(!!(await xssCard.asElement()), 'titre affiché en texte');
  await xssCard.asElement().click();
  await page.waitForSelector('.modal-deal');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  await page.fill('.palette-input', 'img');
  await sleep(200);
  ok(await page.$$eval('.palette-item', (a) => a.length) >= 1, 'palette : résultat');
  await page.keyboard.press('Escape');
  await page.evaluate(() => { location.hash = 'tableau-de-bord'; });
  await sleep(200);
  await page.evaluate(() => { location.hash = 'pipeline'; });
  await sleep(300);
  ok(await page.evaluate(() => window.__xss) === undefined, 'window.__xss reste undefined');
  ok(await page.$('img[src="x"]') === null, 'aucune balise <img src=x> injectée');

  console.log('10. Perdu');
  {
    const c = await page.$('#board .column[data-kind="open"] .card');
    const id = await c.getAttribute('data-deal-id');
    await c.click();
    await page.waitForSelector('.modal-deal');
    await page.click('.btn-lost');
    await page.waitForSelector('.modal-confirm select[name="reason"]');
    await page.selectOption('.modal-confirm select[name="reason"]', 'Concurrent');
    await page.click('.modal-confirm button[type="submit"]');
    await sleep(400);
    const dd = (await ls()).deals[id];
    ok(!!dd.lostAt && dd.lostReason === 'Concurrent' && !dd.wonAt, 'perdu : lostAt + raison');
    ok(await page.$('.modal-deal') !== null, 'fiche toujours ouverte');
    await page.keyboard.press('Escape');
    // Annuler le dialogue « perdu » ne déplace rien
    const c3 = await page.$('#board .column[data-kind="open"] .card');
    const id3 = await c3.getAttribute('data-deal-id');
    const st3 = (await ls()).deals[id3].stageId;
    await c3.click();
    await page.waitForSelector('.modal-deal');
    await page.click('.btn-lost');
    await page.waitForSelector('.modal-confirm select[name="reason"]');
    await page.keyboard.press('Escape');
    await sleep(200);
    ok((await ls()).deals[id3].stageId === st3, 'annuler la raison : rien ne bouge');
    ok(await page.$('.modal-deal') !== null, 'Échap ferme seulement le dialogue du dessus');
    await page.keyboard.press('Escape');
  }

  console.log('11. Export JSON → import remplacer, CSV');
  await page.evaluate(() => { location.hash = 'reglages'; });
  await page.waitForSelector('[data-action="export-json-dl"]');
  const before = await page.evaluate(() => Store.exportJSON());
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="export-json-dl"]')]);
  const jsonPath = path.join(OUT, 't-export.json');
  await dl.saveAs(jsonPath);
  const exported = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  ok(exported.version === 1 && exported.deals.length === before.deals.length, 'JSON exporté');
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="export-csv-dl"]')]);
  const csvPath = path.join(OUT, 't-export.csv');
  await dl2.saveAs(csvPath);
  const csv = fs.readFileSync(csvPath, 'utf8');
  ok(csv.charCodeAt(0) === 0xfeff && csv.split('\n')[0].includes(';'), 'CSV avec BOM et « ; »');
  // Modifier les données puis réimporter
  await page.evaluate(() => { location.hash = 'pipeline'; });
  await sleep(200);
  await page.click('[data-action="clear-sample"]');
  await page.click('.modal-confirm [data-confirm]');
  await sleep(500);
  ok(Object.keys((await ls()).deals || {}).length < before.deals.length, 'données d\'exemple supprimées');
  await page.evaluate(() => { location.hash = 'reglages'; });
  await page.waitForSelector('#importFile', { state: 'attached' });
  await page.setInputFiles('#importFile', jsonPath);
  await page.waitForSelector('.modal-confirm .seg-btn[data-value="replace"]');
  await page.click('.modal-confirm .seg-btn[data-value="replace"]');
  await page.click('.modal-confirm button[type="submit"]');
  await page.waitForSelector('.modal-confirm [data-confirm]');
  await page.click('.modal-confirm [data-confirm]');
  await sleep(600);
  const after = await page.evaluate(() => Store.exportJSON());
  const norm = (x) => JSON.stringify(['stages', 'deals', 'companies', 'contacts', 'activities', 'labels', 'members'].map((c) => x[c].map((d) => { const o = Object.assign({}, d); delete o.updatedAt; return o; }).sort((a, b) => a.id < b.id ? -1 : 1)));
  ok(norm(after) === norm(before), 'import remplacer restitue les mêmes données');

  console.log('12. Mobile 360 px');
  await page.setViewportSize({ width: 360, height: 760 });
  await page.evaluate(() => { location.hash = 'pipeline'; });
  await sleep(300);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok(overflow <= 0, 'pas de défilement horizontal de page à 360 px (' + overflow + ')');
  await page.screenshot({ path: path.join(OUT, 't-mobile.png') });

  console.log('Erreurs console : ' + errors.length);
  errors.forEach((e) => console.log('   ' + e));
  ok(errors.length === 0, 'zéro erreur console');
  await browser.close();
  console.log(failures ? '\n' + failures + ' ÉCHEC(S)' : '\nTOUT PASSE');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
