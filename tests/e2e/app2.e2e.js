// Test du mode artefact (window.claude simulé) : db partagée, lecture seule, hot reload, downloads.
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8799/';
let failures = 0;
function ok(c, m) { if (c) console.log('  ok  ' + m); else { failures++; console.log('  FAIL ' + m); } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function mock(opts) {
  // Exécuté dans la page avant les scripts
  const store = {};
  const listeners = {};
  const seed = opts.seed || {};
  const snap = (c) => ({
    metadata: { fromCache: false },
    docs: Object.keys(store[c] || {}).map((id) => ({ id, metadata: { hasPendingWrites: false }, data: () => Object.freeze(JSON.parse(JSON.stringify(store[c][id]))) }))
  });
  Object.keys(seed).forEach((c) => { store[c] = {}; seed[c].forEach((d) => { store[c][d.id] = d; }); });
  const db = {
    collection(c) {
      store[c] = store[c] || {};
      return {
        onSnapshot(next) { (listeners[c] = listeners[c] || []).push(next); setTimeout(() => next(snap(c)), 30); return () => {}; },
        doc(id) {
          return {
            set: async (body) => { store[c][id] = JSON.parse(JSON.stringify(body)); setTimeout(() => (listeners[c] || []).forEach((f) => f(snap(c))), 5); },
            delete: async () => { delete store[c][id]; setTimeout(() => (listeners[c] || []).forEach((f) => f(snap(c))), 5); }
          };
        }
      };
    }
  };
  window.__mockStore = store;
  window.claude = {
    use: async (cap) => {
      if (cap === 'db') return db;
      if (cap === 'user') return { can: async () => opts.canWrite };
      if (cap === 'downloads') return { save: async (o) => { window.__saved = { filename: o.filename, len: String(o.data).length }; } };
      return null;
    },
    hot: {
      data: opts.hotData || null,
      ready(fn) { fn(opts.hotData || {}); },
      snapshot(fn) { window.__snapFn = fn; }
    }
  };
}

async function run(browser, opts, fn) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(mock, opts);
  await page.goto(BASE + (opts.hash || ''));
  await fn(page);
  ok(errors.length === 0, 'zéro erreur console' + (errors.length ? ' : ' + errors.join(' | ') : ''));
  await page.close();
}

(async () => {
  const browser = await chromium.launch();

  console.log('A. Mode db, écriture autorisée');
  await run(browser, { canWrite: true }, async (page) => {
    await page.waitForSelector('.onboard [data-action="create-pipeline"]:not([disabled])');
    ok(await page.$eval('#sync', (e) => e.dataset.state) === 'db', 'sync = db');
    ok(await page.$eval('#sync .sync-label', (e) => e.textContent) === 'Partagé · à jour', 'libellé « Partagé · à jour »');
    ok(Object.keys(await page.evaluate(() => window.__mockStore.stages || {})).length === 0, 'aucune écriture au chargement');
    await page.click('[data-action="create-pipeline"]');
    await page.waitForSelector('#board .column');
    await sleep(200);
    ok(await page.$$eval('#board .column', (a) => a.length) === 6, '6 colonnes créées');
    ok(Object.keys(await page.evaluate(() => window.__mockStore.stages)).length === 6, 'étapes écrites dans la db');
    ok(Object.keys(await page.evaluate(() => window.__mockStore.members)).length >= 1, 'membre « Moi » créé');
    await page.click('#newDealBtn');
    await page.waitForSelector('.modal-deal');
    await page.keyboard.type('Affaire partagée');
    await page.keyboard.press('Enter');
    await sleep(300);
    ok(Object.values(await page.evaluate(() => window.__mockStore.deals)).some((d) => d.title === 'Affaire partagée'), 'nouvelle affaire écrite (titre sélectionné puis tapé)');
    await page.fill('textarea[data-draft="composer"]', 'brouillon non envoyé');
    const snap = await page.evaluate(() => window.__snapFn && window.__snapFn());
    ok(snap && snap.view === 'pipeline' && !!snap.openDealId && Object.values(snap.drafts.composer).some((d) => d.text === 'brouillon non envoyé'), 'hot.snapshot : vue, fiche, brouillon');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { location.hash = 'reglages'; });
    await page.waitForSelector('[data-action="export-json-dl"]');
    await page.click('[data-action="export-json-dl"]');
    await sleep(200);
    const saved = await page.evaluate(() => window.__saved);
    ok(saved && /^kirving-crm-\d{4}-\d{2}-\d{2}\.json$/.test(saved.filename) && saved.len > 100, 'téléchargement via capacité downloads');
  });

  console.log('B. Mode db, lecture seule');
  await run(browser, { canWrite: false }, async (page) => {
    await page.waitForSelector('.onboard');
    await sleep(300);
    ok(await page.$eval('#sync', (e) => e.dataset.state) === 'readonly', 'sync = readonly');
    ok(await page.$('.banner[data-tone="warn"]') !== null, 'bannière lecture seule');
    ok(await page.$eval('[data-action="create-pipeline"]', (b) => b.disabled), 'bouton « Créer » désactivé');
    ok(await page.$eval('#newDealBtn', (b) => b.hidden || b.disabled), 'Nouvelle affaire masqué');
  });

  console.log('C. Lecture seule avec données + restauration hot reload');
  const now = new Date().toISOString();
  const seed = {
    stages: [{ id: 'st1', name: 'Prospect', order: 1, color: 'blue', kind: 'open', probability: 10, wipLimit: null, createdAt: now, updatedAt: now },
      { id: 'st2', name: 'Gagné', order: 2, color: 'green', kind: 'won', probability: 100, wipLimit: null, createdAt: now, updatedAt: now }],
    deals: [{ id: 'dl1', title: 'Affaire existante', stageId: 'st1', order: 1, companyId: null, contactId: null, amount: 1000, probability: null, closeDate: '', ownerId: null, labels: [], offer: '', source: '', priority: 'normal', description: '', checklist: [], archived: false, wonAt: null, lostAt: null, lostReason: '', createdAt: now, updatedAt: now }],
    companies: [], contacts: [], activities: [], labels: [], members: []
  };
  await run(browser, { canWrite: true, seed, hotData: { view: 'pipeline', openDealId: 'dl1', drafts: { composer: { 'deal:dl1': { type: 'appel', text: 'texte restauré', due: '', done: false } } } } }, async (page) => {
    await page.waitForSelector('.modal-deal');
    ok(await page.$eval('#mTitle', (e) => e.value) === 'Affaire existante', 'fiche rouverte après hot reload');
    ok(await page.$eval('textarea[data-draft="composer"]', (e) => e.value) === 'texte restauré', 'brouillon restauré');
    ok(await page.$eval('.seg-btn[data-type="appel"]', (e) => e.getAttribute('aria-pressed')) === 'true', 'type du compositeur restauré');
  });
  await run(browser, { canWrite: false, seed }, async (page) => {
    await page.waitForSelector('#board .card');
    await sleep(200);
    ok(await page.$('.add-card') === null && await page.$('.column-menu-btn') === null, 'pas d\'ajout ni de menu en lecture seule');
    const c = await page.$('#board .card');
    const b = await c.boundingBox();
    await page.mouse.move(b.x + 20, b.y + 10); await page.mouse.down(); await page.mouse.move(b.x + 400, b.y + 10, { steps: 8 });
    ok(await page.$('.drag-ghost') === null, 'glisser désactivé');
    await page.mouse.up();
    await page.click('#board .card');
    await page.waitForSelector('.modal-deal');
    ok(await page.$eval('#mTitle', (e) => e.disabled) && await page.$('.btn-won') === null, 'fiche en lecture seule');
  });

  await browser.close();
  console.log(failures ? '\n' + failures + ' ÉCHEC(S)' : '\nTOUT PASSE');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
