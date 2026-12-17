'use strict';
// Tests de js/store.js et js/sample.js — node --test tests/
// Aucun module externe : node:test, node:assert, node:vm.

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const STORE_SRC = fs.readFileSync(path.join(ROOT, 'js', 'store.js'), 'utf8');
const SAMPLE_SRC = fs.readFileSync(path.join(ROOT, 'js', 'sample.js'), 'utf8');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const plain = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const KEY = 'kirving-crm-v1';

const FAST = { staleMs: 2000, dbTimeoutMs: 2000, userTimeoutMs: 500, retryMinMs: 5, retryMaxMs: 10, debounceMs: 10 };

// ---------------------------------------------------------------------------
// Faux navigateur
// ---------------------------------------------------------------------------
function makeLocalStorage(map = new Map(), { throwOnAccess = false, quota = Infinity } = {}) {
  return {
    _map: map,
    getItem(k) { if (throwOnAccess) throw new Error('SecurityError'); return map.has(k) ? map.get(k) : null; },
    setItem(k, v) {
      if (throwOnAccess) throw new Error('SecurityError');
      if (String(v).length > quota) { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; }
      map.set(k, String(v));
    },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); }
  };
}

function makeWindow({ localStorage, claude, config, noStorage } = {}) {
  const handlers = {};
  const win = {
    console, setTimeout, clearTimeout,
    addEventListener(type, fn) { (handlers[type] = handlers[type] || []).push(fn); },
    removeEventListener() {},
    _fire(type, ev) { (handlers[type] || []).forEach((fn) => fn(ev)); }
  };
  if (!noStorage) win.localStorage = localStorage || makeLocalStorage();
  if (claude) win.claude = claude;
  win.window = win;
  vm.createContext(win);
  vm.runInContext(STORE_SRC, win, { filename: 'store.js' });
  vm.runInContext(SAMPLE_SRC, win, { filename: 'sample.js' });
  Object.assign(win.Store._config, FAST, config || {});
  return win;
}

function hasUndefined(v) {
  if (v === undefined) return true;
  if (Array.isArray(v)) return v.some(hasUndefined);
  if (v && typeof v === 'object') return Object.keys(v).some((k) => hasUndefined(v[k]));
  return false;
}

function deepFreeze(o) {
  if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); }
  return o;
}

// ---------------------------------------------------------------------------
// Fausse capacité db (collections en mémoire, snapshots asynchrones)
// ---------------------------------------------------------------------------
function makeFakeDb(opts = {}) {
  const colls = new Map();
  const subs = [];
  const latency = opts.latency ?? 5;
  const state = {
    calls: [],                 // {coll,id,op,obj}
    inflight: new Map(),
    maxInflight: new Map(),
    failures: [],              // codes à injecter, consommés dans l'ordre
    deliverServer: opts.deliverServer !== false,
    undefinedSeen: false
  };
  const collMap = (c) => { if (!colls.has(c)) colls.set(c, new Map()); return colls.get(c); };
  const mkDoc = (id, data) => {
    const frozen = deepFreeze(JSON.parse(JSON.stringify(data)));
    return { id, exists: true, data: () => frozen, metadata: { fromCache: false, hasPendingWrites: false } };
  };
  function makeSnap(sub, fromCache) {
    const m = collMap(sub.coll);
    const docs = [];
    const changes = [];
    for (const [id, data] of m) {
      const doc = mkDoc(id, data);
      docs.push(doc);
      const s = JSON.stringify(data);
      if (!sub.seen.has(id)) changes.push({ type: 'added', doc });
      else if (sub.seen.get(id) !== s) changes.push({ type: 'modified', doc });
    }
    for (const id of sub.seen.keys()) {
      if (!m.has(id)) changes.push({ type: 'removed', doc: { id, exists: false, data: () => undefined, metadata: {} } });
    }
    sub.seen = new Map([...m].map(([id, d]) => [id, JSON.stringify(d)]));
    return { docs, size: docs.length, metadata: { fromCache, hasPendingWrites: false }, docChanges: () => changes };
  }
  function notify(coll) {
    subs.filter((s) => s.coll === coll && !s.closed && s.live).forEach((s) => s.next(makeSnap(s, false)));
  }
  function write(coll, id, obj) {
    const key = coll + '/' + id;
    if (obj && hasUndefined(obj)) state.undefinedSeen = true;
    state.calls.push({ coll, id, op: obj ? 'set' : 'delete', obj: plain(obj) });
    const n = (state.inflight.get(key) || 0) + 1;
    state.inflight.set(key, n);
    state.maxInflight.set(key, Math.max(n, state.maxInflight.get(key) || 0));
    return new Promise((resolve, reject) => setTimeout(() => {
      state.inflight.set(key, state.inflight.get(key) - 1);
      const f = state.failures.shift();
      if (f) { const e = new Error('fake ' + f); e.code = f; reject(e); return; }
      if (obj) collMap(coll).set(id, JSON.parse(JSON.stringify(obj))); else collMap(coll).delete(id);
      notify(coll);
      resolve();
    }, latency));
  }
  const db = {
    state,
    collection(coll) {
      return {
        onSnapshot(next, err) {
          const sub = { coll, next, err, seen: new Map(), closed: false, live: false };
          subs.push(sub);
          setTimeout(() => {
            if (opts.listenError && (!opts.listenErrorColl || opts.listenErrorColl === coll)) {
              sub.closed = true;
              err({ code: opts.listenError, message: 'fake listen error' });
              return;
            }
            next(makeSnap(sub, true));
            if (state.deliverServer) setTimeout(() => { if (!sub.closed) { sub.live = true; next(makeSnap(sub, false)); } }, latency);
          }, 1);
          return () => { sub.closed = true; };
        },
        doc(id) {
          return { set: (obj) => write(coll, id, obj), delete: () => write(coll, id, null) };
        }
      };
    },
    seed(coll, id, data) { collMap(coll).set(id, Object.assign({ id }, data)); },
    externalSet(coll, id, data) { collMap(coll).set(id, Object.assign({ id }, data)); notify(coll); },
    externalDelete(coll, id) { collMap(coll).delete(id); notify(coll); },
    releaseServer() {
      state.deliverServer = true;
      subs.filter((s) => !s.closed && !s.live).forEach((s) => { s.live = true; s.next(makeSnap(s, false)); });
    },
    fail(...codes) { state.failures.push(...codes); },
    get(coll, id) { return plain(collMap(coll).get(id)); },
    size(coll) { return collMap(coll).size; }
  };
  return db;
}

function makeClaude(db, { user = null, dbDelay = 0, dbNever = false } = {}) {
  return {
    use(name) {
      if (name === 'db') {
        if (dbNever) return new Promise(() => {});
        return new Promise((r) => setTimeout(() => r(db), dbDelay));
      }
      if (name === 'user') return Promise.resolve(user);
      return Promise.resolve(null);
    }
  };
}

function recordEvents(Store) {
  const events = [];
  Store.on((e) => events.push(plain(e)));
  return events;
}

// ---------------------------------------------------------------------------
// Mode local
// ---------------------------------------------------------------------------
describe('mode local', () => {
  test('sans window.claude → local, prêt, éditable', async () => {
    const win = makeWindow();
    const res = await win.Store.init();
    assert.deepEqual(plain(res), { mode: 'local', readOnly: false });
    const st = win.Store.status;
    assert.equal(st.mode, 'local');
    assert.equal(st.ready, true);
    assert.equal(st.stale, false);
    assert.equal(st.error, null);
    assert.equal(st.fallback, false);
    assert.equal(st.persistent, true);
    assert.deepEqual(plain(win.Store.COLLECTIONS), ['stages', 'deals', 'companies', 'contacts', 'activities', 'labels', 'members']);
    assert.equal(win.Store.init(), win.Store.init(), 'init idempotent');
  });

  test('écrire avant init est refusé', async () => {
    const win = makeWindow();
    await assert.rejects(win.Store.put('deals', { title: 'x' }), (e) => e.code === 'not_ready');
  });

  test('put / get / all / patch / remove + notifications + persistance débouncée', async () => {
    const ls = makeLocalStorage();
    const win = makeWindow({ localStorage: ls });
    const { Store } = win;
    await Store.init();
    const events = recordEvents(Store);

    const p = Store.put('companies', { id: 'c1', name: 'Alpes', notes: undefined });
    // optimiste : visible et notifié immédiatement
    assert.equal(Store.get('companies', 'c1').name, 'Alpes');
    assert.deepEqual(events, [{ coll: 'companies', ids: ['c1'], source: 'local' }]);
    assert.equal(ls.getItem(KEY), null, 'pas encore écrit (debounce)');
    const saved = await p;
    assert.equal(saved.id, 'c1');
    const raw = JSON.parse(ls.getItem(KEY));
    assert.equal(raw.companies.c1.name, 'Alpes');
    assert.ok(!('notes' in raw.companies.c1), 'undefined retiré');
    assert.ok(raw.companies.c1.createdAt && raw.companies.c1.updatedAt);

    // copies non gelées, indépendantes
    const copy = Store.get('companies', 'c1');
    copy.name = 'modifié';
    assert.equal(Store.get('companies', 'c1').name, 'Alpes');
    assert.equal(Object.isFrozen(Store.all('companies')[0]), false);

    const created = Store.get('companies', 'c1').createdAt;
    await wait(3);
    await Store.patch('companies', 'c1', { city: 'Voiron' });
    const c = Store.get('companies', 'c1');
    assert.equal(c.city, 'Voiron');
    assert.equal(c.name, 'Alpes');
    assert.equal(c.createdAt, created, 'createdAt conservé');
    assert.ok(c.updatedAt >= created);

    // put sans createdAt conserve celui du doc existant
    await Store.put('companies', { id: 'c1', name: 'Alpes 2' });
    assert.equal(Store.get('companies', 'c1').createdAt, created);

    // put sans id → id généré
    const gen = await Store.put('deals', { title: 'Sans id' });
    assert.match(gen.id, /^[a-z0-9]+$/);
    assert.equal(Store.get('deals', gen.id).title, 'Sans id');

    await Store.remove('companies', 'c1');
    assert.equal(Store.get('companies', 'c1'), undefined);
    assert.equal(JSON.parse(ls.getItem(KEY)).companies.c1, undefined);
    assert.deepEqual(events.at(-1), { coll: 'companies', ids: ['c1'], source: 'local' });

    await assert.rejects(Store.patch('companies', 'nope', { a: 1 }), (e) => e.code === 'not_found');
    await assert.rejects(Store.put('unknown', { id: 'x' }), (e) => e.code === 'invalid_argument');
    await assert.rejects(Store.put('deals', { id: 'bad id!' }), (e) => e.code === 'invalid_argument');
    await Store.remove('companies', 'absent'); // idempotent
  });

  test('plusieurs mutations rapides → une seule écriture localStorage', async () => {
    const ls = makeLocalStorage();
    let writes = 0;
    const orig = ls.setItem;
    ls.setItem = function (k, v) { writes++; return orig.call(this, k, v); };
    const win = makeWindow({ localStorage: ls });
    await win.Store.init();
    const ps = [];
    for (let i = 0; i < 5; i++) ps.push(win.Store.put('deals', { id: 'd' + i, title: 'T' + i }));
    await Promise.all(ps);
    assert.equal(writes, 1);
    assert.equal(Object.keys(JSON.parse(ls.getItem(KEY)).deals).length, 5);
  });

  test('rechargement : un nouveau contexte relit les données', async () => {
    const map = new Map();
    const a = makeWindow({ localStorage: makeLocalStorage(map) });
    await a.Store.init();
    await a.Store.put('stages', { id: 'st1', name: 'Prospect', order: 1 });
    const b = makeWindow({ localStorage: makeLocalStorage(map) });
    await b.Store.init();
    assert.equal(b.Store.get('stages', 'st1').name, 'Prospect');
  });

  test('synchro entre onglets via l\'événement storage (source remote)', async () => {
    const map = new Map();
    const a = makeWindow({ localStorage: makeLocalStorage(map) });
    const b = makeWindow({ localStorage: makeLocalStorage(map) });
    await a.Store.init();
    await b.Store.init();
    const events = recordEvents(b.Store);
    await a.Store.put('deals', { id: 'x1', title: 'Depuis A' });
    b._fire('storage', { key: KEY, newValue: map.get(KEY) });
    assert.equal(b.Store.get('deals', 'x1').title, 'Depuis A');
    assert.deepEqual(events, [{ coll: 'deals', ids: ['x1'], source: 'remote' }]);

    await a.Store.remove('deals', 'x1');
    b._fire('storage', { key: KEY, newValue: map.get(KEY) });
    assert.equal(b.Store.get('deals', 'x1'), undefined);

    // une clé étrangère est ignorée
    b._fire('storage', { key: 'autre', newValue: '{}' });
    assert.equal(events.length, 2);
  });

  test('écriture locale en attente non écrasée par un autre onglet, et fusion à l\'écriture', async () => {
    const map = new Map();
    const a = makeWindow({ localStorage: makeLocalStorage(map) });
    const b = makeWindow({ localStorage: makeLocalStorage(map), config: { debounceMs: 60 } });
    await a.Store.init();
    await b.Store.init();
    const pb = b.Store.put('deals', { id: 'shared', title: 'B' });
    await a.Store.put('deals', { id: 'shared', title: 'A' });
    await a.Store.put('deals', { id: 'onlyA', title: 'A seul' });
    b._fire('storage', { key: KEY });
    assert.equal(b.Store.get('deals', 'shared').title, 'B', 'état local en attente conservé');
    assert.equal(b.Store.get('deals', 'onlyA').title, 'A seul');
    await pb;
    const raw = JSON.parse(map.get(KEY));
    assert.equal(raw.deals.shared.title, 'B');
    assert.equal(raw.deals.onlyA.title, 'A seul', 'la sauvegarde de B ne perd pas le doc écrit par A');
  });

  test('localStorage inaccessible → mémoire seule (persistent:false)', async () => {
    const win = makeWindow({ localStorage: makeLocalStorage(new Map(), { throwOnAccess: true }) });
    const res = await win.Store.init();
    assert.equal(res.mode, 'local');
    assert.equal(win.Store.status.persistent, false);
    await win.Store.put('deals', { id: 'm1', title: 'mémoire' });
    assert.equal(win.Store.get('deals', 'm1').title, 'mémoire');
  });

  test('quota localStorage dépassé → rejet quota_exceeded + onError', async () => {
    const win = makeWindow({ localStorage: makeLocalStorage(new Map(), { quota: 50 }) });
    await win.Store.init();
    const errors = [];
    win.Store.onError((e) => errors.push(plain(e)));
    await assert.rejects(win.Store.put('deals', { id: 'big', title: 'x'.repeat(100) }), (e) => e.code === 'quota_exceeded');
    assert.equal(errors[0].code, 'quota_exceeded');
    assert.equal(win.Store.get('deals', 'big').title.length, 100, 'la mémoire garde la saisie');
  });

  test('document > 256 Kio refusé sans passer en lecture seule', async () => {
    const win = makeWindow();
    await win.Store.init();
    await assert.rejects(win.Store.put('deals', { id: 'huge', description: 'é'.repeat(140 * 1024) }), (e) => e.code === 'invalid_argument' && e.reason === 'shape');
    assert.equal(win.Store.get('deals', 'huge'), undefined);
    assert.equal(win.Store.status.readOnly, false);
  });

  test('batch() regroupe les notifications', async () => {
    const win = makeWindow();
    await win.Store.init();
    const events = recordEvents(win.Store);
    const ret = win.Store.batch(() => {
      win.Store.put('deals', { id: 'a', title: 'a' });
      win.Store.put('deals', { id: 'b', title: 'b' });
      win.Store.put('companies', { id: 'c', name: 'c' });
      assert.equal(events.length, 0);
      return 42;
    });
    assert.equal(ret, 42);
    assert.deepEqual(events, [
      { coll: 'deals', ids: ['a', 'b'], source: 'local' },
      { coll: 'companies', ids: ['c'], source: 'local' }
    ]);
    await win.Store.flush();
  });

  test('on() / onStatus() renvoient un unsubscribe', async () => {
    const win = makeWindow();
    const statuses = [];
    const offS = win.Store.onStatus((s) => statuses.push(plain(s)));
    await win.Store.init();
    assert.ok(statuses.some((s) => s.mode === 'local' && s.ready === true));
    offS();
    const events = [];
    const off = win.Store.on((e) => events.push(e));
    off();
    await win.Store.put('deals', { id: 'z', title: 'z' });
    assert.equal(events.length, 0);
  });

  test('Store.uid() : caractères autorisés et unicité', () => {
    const win = makeWindow();
    const ids = new Set();
    for (let i = 0; i < 2000; i++) {
      const id = win.Store.uid();
      assert.match(id, /^[a-z0-9]{10,}$/);
      ids.add(id);
    }
    assert.equal(ids.size, 2000);
  });
});

// ---------------------------------------------------------------------------
// Repli vers le mode local
// ---------------------------------------------------------------------------
describe('repli local', () => {
  test('claude.use("db") → null : local avec fallback:true', async () => {
    const claude = { use: async () => null };
    const win = makeWindow({ claude });
    const res = await win.Store.init();
    assert.equal(res.mode, 'local');
    assert.equal(win.Store.status.fallback, true);
    assert.equal(win.Store.status.stale, false);
  });

  test('claude.use("db") ne répond jamais : repli après dbTimeoutMs', async () => {
    const win = makeWindow({ claude: makeClaude(null, { dbNever: true }), config: { dbTimeoutMs: 40, staleMs: 1000 } });
    const t0 = Date.now();
    const res = await win.Store.init();
    assert.equal(res.mode, 'local');
    assert.ok(Date.now() - t0 >= 35);
    assert.equal(win.Store.status.fallback, true);
  });

  test('claude.use("db") qui rejette → local', async () => {
    const claude = { use: async (n) => { if (n === 'db') throw new Error('nope'); return null; } };
    const win = makeWindow({ claude });
    assert.equal((await win.Store.init()).mode, 'local');
  });

  test('claude.use n\'est pas appelé pendant le tour synchrone', () => {
    let called = false;
    const claude = { use: async () => { called = true; return null; } };
    const win = makeWindow({ claude });
    win.Store.init();
    assert.equal(called, false);
  });
});

// ---------------------------------------------------------------------------
// Mode db
// ---------------------------------------------------------------------------
describe('mode db', () => {
  test('init : souscription unique par collection, ready après snapshots serveur, aucune écriture', async () => {
    const db = makeFakeDb();
    db.seed('deals', 'd1', { title: 'Existante', stageId: 's1' });
    db.seed('stages', 's1', { name: 'Prospect', order: 1 });
    let subscribeCount = 0;
    const origColl = db.collection;
    db.collection = (c) => {
      const ref = origColl(c);
      const orig = ref.onSnapshot;
      ref.onSnapshot = (...a) => { subscribeCount++; return orig(...a); };
      return ref;
    };
    const win = makeWindow({ claude: makeClaude(db) });
    const statuses = [];
    win.Store.onStatus((s) => statuses.push(plain(s)));
    const events = recordEvents(win.Store);
    const res = await win.Store.init();
    assert.deepEqual(plain(res), { mode: 'db', readOnly: false });
    assert.equal(win.Store.status.ready, true);
    assert.equal(win.Store.status.stale, false);
    assert.equal(subscribeCount, 7);
    assert.equal(win.Store.get('deals', 'd1').title, 'Existante');
    assert.equal(win.Store.get('deals', 'd1').id, 'd1');
    assert.equal(Object.isFrozen(win.Store.get('deals', 'd1')), false);
    assert.ok(events.some((e) => e.coll === 'deals' && e.source === 'remote' && e.ids.includes('d1')));
    assert.equal(db.state.calls.length, 0, 'jamais d\'écriture au chargement');
    // ready n'est passé à true qu'une fois
    assert.equal(statuses.filter((s) => s.ready).length >= 1, true);
    assert.equal(statuses.find((s) => s.ready).mode, 'db');
    await win.Store.whenReady();
  });

  test('ready seulement quand TOUTES les collections ont un snapshot non-cache', async () => {
    const db = makeFakeDb({ deliverServer: false });
    const win = makeWindow({ claude: makeClaude(db), config: { staleMs: 5000 } });
    win.Store.init();
    await wait(30);
    assert.equal(win.Store.status.mode, 'db');
    assert.equal(win.Store.status.ready, false);
    db.releaseServer();
    assert.equal(win.Store.status.ready, true);
  });

  test('changements distants → mémoire + Store.on source remote', async () => {
    const db = makeFakeDb();
    const win = makeWindow({ claude: makeClaude(db) });
    await win.Store.init();
    const events = recordEvents(win.Store);
    db.externalSet('companies', 'cX', { name: 'Distante' });
    assert.equal(win.Store.get('companies', 'cX').name, 'Distante');
    assert.deepEqual(events, [{ coll: 'companies', ids: ['cX'], source: 'remote' }]);
    db.externalDelete('companies', 'cX');
    assert.equal(win.Store.get('companies', 'cX'), undefined);
    assert.deepEqual(events.at(-1), { coll: 'companies', ids: ['cX'], source: 'remote' });
  });

  test('put/patch/remove : optimiste, puis set/delete du doc complet', async () => {
    const db = makeFakeDb();
    const win = makeWindow({ claude: makeClaude(db) });
    await win.Store.init();
    const events = recordEvents(win.Store);
    const p = win.Store.put('deals', { id: 'n1', title: 'Nouvelle', amount: 1000, extra: undefined });
    assert.equal(win.Store.get('deals', 'n1').title, 'Nouvelle');
    assert.deepEqual(events, [{ coll: 'deals', ids: ['n1'], source: 'local' }]);
    await p;
    assert.equal(db.get('deals', 'n1').title, 'Nouvelle');
    await win.Store.patch('deals', 'n1', { amount: 2000 });
    assert.deepEqual(plain(db.state.calls.at(-1).obj).amount, 2000);
    assert.equal(db.state.calls.at(-1).obj.title, 'Nouvelle', 'doc complet envoyé');
    await win.Store.remove('deals', 'n1');
    assert.equal(db.get('deals', 'n1'), undefined);
    assert.equal(db.state.calls.at(-1).op, 'delete');
    assert.equal(db.state.undefinedSeen, false);
    await wait(10);
    assert.equal(win.Store.get('deals', 'n1'), undefined);
  });

  test('coalescence : une seule écriture en vol par doc, seul le dernier état est envoyé', async () => {
    const db = makeFakeDb({ latency: 15 });
    const win = makeWindow({ claude: makeClaude(db) });
    await win.Store.init();
    await win.Store.put('deals', { id: 'k', title: 'v0', n: 0 });
    db.state.calls.length = 0;
    const ps = [];
    for (let i = 1; i <= 6; i++) ps.push(win.Store.patch('deals', 'k', { n: i, title: 'v' + i }));
    // pendant ce temps, un autre doc s'écrit en parallèle (files indépendantes)
    ps.push(win.Store.put('deals', { id: 'other', title: 'o' }));
    assert.equal(win.Store.get('deals', 'k').n, 6, 'mémoire optimiste = dernier état');
    await Promise.all(ps);
    const kCalls = db.state.calls.filter((c) => c.id === 'k');
    assert.equal(kCalls.length, 2, 'première écriture + dernier état coalescé');
    assert.equal(kCalls[0].obj.n, 1);
    assert.equal(kCalls[1].obj.n, 6);
    assert.equal(db.state.maxInflight.get('deals/k'), 1);
    assert.equal(db.get('deals', 'k').n, 6);
    await wait(30);
    assert.equal(win.Store.get('deals', 'k').n, 6, 'les échos intermédiaires n\'ont pas fait reculer la mémoire');
  });

  test('unavailable → une seule nouvelle tentative puis succès', async () => {
    const db = makeFakeDb();
    const win = makeWindow({ claude: makeClaude(db) });
    await win.Store.init();
    db.fail('unavailable');
    await win.Store.put('deals', { id: 'r1', title: 'retry' });
    assert.equal(db.state.calls.filter((c) => c.id === 'r1').length, 2);
    assert.equal(db.get('deals', 'r1').title, 'retry');
  });

  test('unavailable deux fois → rejet, mémoire ramenée à l\'état serveur', async () => {
    const db = makeFakeDb();
    db.seed('deals', 'r2', { title: 'serveur' });
    const win = makeWindow({ claude: makeClaude(db) });
    await win.Store.init();
    const errors = [];
    win.Store.onError((e) => errors.push(plain(e)));
    const events = recordEvents(win.Store);
    db.fail('unavailable', 'unavailable');
    const p = win.Store.patch('deals', 'r2', { title: 'local' });
    assert.equal(win.Store.get('deals', 'r2').title, 'local');
    await assert.rejects(p, (e) => e.code === 'unavailable');
    assert.equal(db.state.calls.filter((c) => c.id === 'r2').length, 2, 'pas plus d\'une nouvelle tentative');
    assert.equal(win.Store.get('deals', 'r2').title, 'serveur');
    assert.deepEqual(events.at(-1), { coll: 'deals', ids: ['r2'], source: 'remote' });
    assert.equal(errors[0].code, 'unavailable');
    assert.equal(errors[0].coll, 'deals');
    assert.equal(win.Store.status.readOnly, false);
  });

  test('quota_exceeded → rejet explicite + onError, pas de nouvelle tentative', async () => {
    const db = makeFakeDb();
    const win = makeWindow({ claude: makeClaude(db) });
    await win.Store.init();
    const errors = [];
    win.Store.onError((e) => errors.push(plain(e)));
    db.fail('quota_exceeded');
    await assert.rejects(win.Store.put('deals', { id: 'q', title: 'q' }), (e) => e.code === 'quota_exceeded');
    assert.equal(db.state.calls.length, 1);
    assert.equal(errors[0].code, 'quota_exceeded');
    assert.equal(win.Store.get('deals', 'q'), undefined, 'création annulée en mémoire');
  });

  test('invalid_argument (forme valide) → lecture seule pour la visite', async () => {
    const db = makeFakeDb();
    const win = makeWindow({ claude: makeClaude(db) });
    await win.Store.init();
    const statuses = [];
    win.Store.onStatus((s) => statuses.push(plain(s)));
    db.fail('invalid_argument');
    await assert.rejects(win.Store.put('deals', { id: 'ro', title: 'x' }), (e) => e.code === 'invalid_argument');
    assert.equal(win.Store.status.readOnly, true);
    assert.ok(statuses.some((s) => s.readOnly));
    assert.equal(win.Store.get('deals', 'ro'), undefined);
    const before = db.state.calls.length;
    await assert.rejects(win.Store.put('deals', { id: 'ro2', title: 'y' }), (e) => e.code === 'read_only');
    await assert.rejects(win.Store.patch('deals', 'ro', {}), (e) => e.code === 'read_only');
    await assert.rejects(win.Store.remove('deals', 'ro'), (e) => e.code === 'read_only');
    await assert.rejects(win.Store.importJSON({ deals: [] }), (e) => e.code === 'read_only');
    assert.equal(db.state.calls.length, before);
  });

  test('user.can("data.write") === false → readOnly dès init', async () => {
    const db = makeFakeDb();
    const user = { can: async (p) => (p === 'data.write' ? false : true) };
    const win = makeWindow({ claude: makeClaude(db, { user }) });
    const res = await win.Store.init();
    assert.deepEqual(plain(res), { mode: 'db', readOnly: true });
    await assert.rejects(win.Store.put('deals', { id: 'x', title: 'x' }), (e) => e.code === 'read_only');
    assert.equal(db.state.calls.length, 0);
  });

  test('user.can → null (inconnu) ou user null → édition conservée', async () => {
    for (const user of [null, { can: async () => null }, { can: async () => { throw new Error('x'); } }]) {
      const db = makeFakeDb();
      const win = makeWindow({ claude: makeClaude(db, { user }) });
      const res = await win.Store.init();
      assert.equal(res.readOnly, false);
      await win.Store.put('deals', { id: 'ok', title: 'ok' });
      assert.equal(db.get('deals', 'ok').title, 'ok');
    }
  });

  test('connexion lente : stale après staleMs, init résout, puis ready efface stale', async () => {
    const db = makeFakeDb({ deliverServer: false });
    const win = makeWindow({ claude: makeClaude(db), config: { staleMs: 40 } });
    db.seed('deals', 'c1', { title: 'en cache' });
    const t0 = Date.now();
    const res = await win.Store.init();
    assert.ok(Date.now() - t0 >= 35);
    assert.equal(res.mode, 'db');
    assert.equal(win.Store.status.stale, true);
    assert.equal(win.Store.status.ready, false);
    assert.equal(win.Store.get('deals', 'c1').title, 'en cache', 'données du cache disponibles');
    db.releaseServer();
    assert.equal(win.Store.status.ready, true);
    assert.equal(win.Store.status.stale, false);
  });

  test('erreur terminale d\'un listener → status.error, pas de resouscription, init résout', async () => {
    const db = makeFakeDb({ listenError: 'revoked', listenErrorColl: 'deals' });
    let subs = 0;
    const origColl = db.collection;
    db.collection = (c) => { const r = origColl(c); const o = r.onSnapshot; r.onSnapshot = (...a) => { subs++; return o(...a); }; return r; };
    const win = makeWindow({ claude: makeClaude(db), config: { staleMs: 5000 } });
    const errors = [];
    win.Store.onError((e) => errors.push(plain(e)));
    const res = await win.Store.init();
    assert.equal(res.mode, 'db');
    assert.equal(win.Store.status.error, 'revoked');
    assert.equal(win.Store.status.ready, false);
    assert.equal(win.Store.status.stale, false);
    await wait(30);
    assert.equal(subs, 7, 'aucune resouscription');
    assert.equal(errors[0].op, 'listen');
  });

  test('db qui arrive après le minuteur stale mais avant le repli', async () => {
    const db = makeFakeDb();
    const win = makeWindow({ claude: makeClaude(db, { dbDelay: 50 }), config: { staleMs: 20, dbTimeoutMs: 500 } });
    const res = await win.Store.init();
    assert.equal(res.mode, 'db');
    await win.Store.whenReady();
    assert.equal(win.Store.status.ready, true);
    assert.equal(win.Store.status.stale, false);
  });
});

// ---------------------------------------------------------------------------
// Export / import / données d'exemple
// ---------------------------------------------------------------------------
async function loadDataset(Store, Sample, today) {
  const ds = Sample.dataset(today);
  const ps = [];
  Store.batch(() => {
    for (const coll of Store.COLLECTIONS) for (const d of ds[coll]) ps.push(Store.put(coll, d));
  });
  await Promise.all(ps);
  return ds;
}

function stripVolatile(exp) {
  const o = plain(exp);
  delete o.exportedAt;
  for (const k of Object.keys(o)) if (Array.isArray(o[k])) o[k].sort((a, b) => (a.id < b.id ? -1 : 1));
  return o;
}

describe('export / import', () => {
  test('export → import(replace) : aller-retour identique (local)', async () => {
    const win = makeWindow();
    const { Store, Sample } = win;
    await Store.init();
    await loadDataset(Store, Sample);
    const exp = plain(Store.exportJSON());
    assert.equal(exp.version, 1);
    assert.ok(exp.exportedAt);
    for (const c of Store.COLLECTIONS) assert.ok(Array.isArray(exp[c]));
    assert.ok(JSON.stringify(exp).length > 1000, 'sérialisable');

    // on abîme l'état
    await Store.put('deals', { id: 'intrus', title: 'à supprimer' });
    await Store.patch('companies', exp.companies[0].id, { name: 'Renommée' });
    await Store.remove('contacts', exp.contacts[0].id);

    const stats = await Store.importJSON(JSON.parse(JSON.stringify(exp)), { replace: true });
    assert.equal(stats.removed, 1);
    assert.equal(stats.written, 2);
    assert.deepEqual(stripVolatile(Store.exportJSON()), stripVolatile(exp));
  });

  test('import fusion : ajoute/remplace sans supprimer', async () => {
    const win = makeWindow();
    await win.Store.init();
    await win.Store.put('deals', { id: 'keep', title: 'gardée' });
    await win.Store.importJSON({ version: 1, deals: [{ id: 'new1', title: 'importée', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' }] }, { replace: false });
    assert.equal(win.Store.get('deals', 'keep').title, 'gardée');
    const d = win.Store.get('deals', 'new1');
    assert.equal(d.createdAt, '2026-01-01T00:00:00.000Z');
    assert.equal(d.updatedAt, '2026-01-02T00:00:00.000Z', 'horodatages importés conservés');
  });

  test('import : validation de forme', async () => {
    const win = makeWindow();
    await win.Store.init();
    const bad = [
      null, 42, [], {}, { version: 2, deals: [] }, { foo: [] }, { deals: {} }, { deals: [null] },
      { deals: [{ title: 'sans id' }] }, { deals: [{ id: 12 }] }, { deals: [{ id: 'a b' }] }, '{pas du json'
    ];
    for (const b of bad) {
      await assert.rejects(win.Store.importJSON(b, { replace: true }), (e) => e.code === 'invalid_import', JSON.stringify(b));
    }
    await win.Store.importJSON(JSON.stringify({ deals: [{ id: 'ok1', title: 'chaîne JSON acceptée' }] }));
    assert.ok(win.Store.get('deals', 'ok1'));
  });

  test('export → import(replace) en mode db', async () => {
    const db = makeFakeDb();
    db.seed('deals', 'old', { title: 'ancienne' });
    const win = makeWindow({ claude: makeClaude(db) });
    await win.Store.init();
    const exp = { version: 1, deals: [{ id: 'n1', title: 'A' }], stages: [{ id: 's1', name: 'Prospect', order: 1 }] };
    await win.Store.importJSON(exp, { replace: true });
    assert.equal(db.get('deals', 'old'), undefined);
    assert.equal(db.get('deals', 'n1').title, 'A');
    assert.equal(db.get('stages', 's1').name, 'Prospect');
    assert.equal(win.Store.all('deals').length, 1);
  });
});

describe('données d\'exemple', () => {
  test('clearSample supprime les docs sample et préserve les données réelles', async () => {
    const win = makeWindow();
    const { Store, Sample } = win;
    await Store.init();
    const ds = await loadDataset(Store, Sample);
    assert.equal(Store.hasSample(), true);
    // donnée réelle accrochée à une étape, une entreprise et une étiquette d'exemple
    const stageId = ds.stages[1].id;
    const labelId = ds.labels[0].id;
    const ownerId = ds.members[0].id;
    await Store.put('deals', { id: 'real1', title: 'Réelle', stageId, companyId: ds.companies[0].id, contactId: ds.contacts[0].id, labels: [labelId], ownerId });
    await Store.put('activities', { id: 'realA', type: 'note', text: 'x', dealId: ds.deals[0].id, companyId: null, contactId: null, authorId: null });
    await Store.put('companies', { id: 'realC', name: 'Vraie' });

    const res = await Store.clearSample();
    assert.equal(res.kept, 3);
    assert.equal(Store.hasSample(), false);
    for (const c of Store.COLLECTIONS) for (const d of Store.all(c)) assert.notEqual(d.sample, true);
    assert.deepEqual(plain(Store.all('stages').map((s) => s.id)), [stageId]);
    assert.deepEqual(plain(Store.all('labels').map((s) => s.id)), [labelId]);
    assert.deepEqual(plain(Store.all('members').map((s) => s.id)), [ownerId]);
    const real = Store.get('deals', 'real1');
    assert.equal(real.stageId, stageId);
    assert.equal(real.companyId, null);
    assert.equal(real.contactId, null);
    assert.equal(Store.get('activities', 'realA').dealId, null);
    assert.ok(Store.get('companies', 'realC'));
    assert.equal(Store.all('deals').length, 1);
    assert.equal(Store.all('contacts').length, 0);
  });

  test('Sample.defaults() : pipeline Kirving, étiquettes, membre « Moi »', () => {
    const win = makeWindow();
    const def = plain(win.Sample.defaults());
    assert.deepEqual(def.stages.map((s) => [s.name, s.kind, s.probability, s.color]), [
      ['Prospect', 'open', 10, 'slate'], ['Qualification', 'open', 25, 'blue'], ['Proposition envoyée', 'open', 50, 'sky'],
      ['Négociation', 'open', 75, 'orange'], ['Gagné', 'won', 100, 'green'], ['Perdu', 'lost', 0, 'red']
    ]);
    assert.ok(def.stages.every((s, i, a) => s.wipLimit === null && (i === 0 || s.order > a[i - 1].order)));
    assert.deepEqual(def.labels.map((l) => l.name), ['Audros V2026', 'Stratégique', 'Récurrent', 'Appel d\'offres', 'Urgent', 'Partenaire']);
    assert.deepEqual(def.members.map((m) => [m.name, m.initials, m.color]), [['Moi', 'MO', '#3172E1']]);
    const ids = [...def.stages, ...def.labels, ...def.members].map((d) => d.id);
    assert.equal(new Set(ids).size, ids.length);
    ids.forEach((id) => assert.match(id, /^[A-Za-z0-9]+$/));
    assert.ok(def.stages.every((s) => !s.sample));
  });

  test('Sample.dataset() : volumes, sample:true, ids, formats de dates', () => {
    const win = makeWindow();
    const today = new Date(2026, 11, 17, 15, 30);
    const ds = plain(win.Sample.dataset(today));
    assert.equal(ds.stages.length, 6);
    assert.equal(ds.labels.length, 6);
    assert.ok(ds.members.length >= 3 && ds.members.length <= 4);
    assert.ok(ds.companies.length >= 6);
    assert.ok(ds.contacts.length >= 9);
    assert.ok(ds.deals.length >= 14);
    assert.ok(ds.activities.length >= 15);
    const all = Object.values(ds).flat();
    assert.ok(all.every((d) => d.sample === true));
    assert.ok(all.every((d) => /^s[A-Za-z0-9]+$/.test(d.id)));
    for (const [coll, list] of Object.entries(ds)) {
      assert.equal(new Set(list.map((d) => d.id)).size, list.length, 'ids uniques dans ' + coll);
    }
    assert.ok(!hasUndefined(ds));
    const YMD = /^\d{4}-\d{2}-\d{2}$/;
    const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
    for (const d of ds.deals) {
      assert.ok(d.closeDate === '' || YMD.test(d.closeDate), d.closeDate);
      assert.ok(ISO.test(d.createdAt));
      if (d.wonAt) assert.ok(ISO.test(d.wonAt) && new Date(d.wonAt) <= today && new Date(d.createdAt) < new Date(d.wonAt));
      if (d.lostAt) assert.ok(ISO.test(d.lostAt) && d.lostReason);
      assert.ok(d.amount >= 3000 && d.amount <= 120000);
      assert.ok(['low', 'normal', 'high'].includes(d.priority));
      assert.ok(win.Sample.OFFERS.includes(d.offer), d.offer);
      assert.ok(win.Sample.SOURCES.includes(d.source), d.source);
      assert.ok(Array.isArray(d.checklist) && Array.isArray(d.labels));
      assert.equal(d.archived, false);
    }
    for (const a of ds.activities) {
      assert.ok(['note', 'appel', 'email', 'reunion', 'tache'].includes(a.type));
      assert.ok(a.dueDate === '' || YMD.test(a.dueDate));
      if (a.type !== 'tache') assert.equal(a.dueDate, '');
      assert.ok(new Date(a.createdAt) <= today);
    }
    for (const c of ds.contacts) {
      assert.match(c.phone, /^04 76 00 00 \d\d$/);
      assert.match(c.email, /^[a-z.]+@exemple\.fr$/);
    }
    for (const c of ds.companies) assert.match(c.website, /^https:\/\/exemple\.fr\//);

    // Répartition : toutes les étapes ont des affaires ; tâches en retard / aujourd'hui / à venir ; gains sur ≥ 5 mois.
    const stageKinds = Object.fromEntries(ds.stages.map((s) => [s.id, s.kind]));
    for (const s of ds.stages) assert.ok(ds.deals.some((d) => d.stageId === s.id), 'étape vide : ' + s.name);
    const ymd = win.Sample.ymd(today);
    const tasks = ds.activities.filter((a) => a.type === 'tache' && !a.done);
    assert.ok(tasks.some((t) => t.dueDate && t.dueDate < ymd), 'tâche en retard');
    assert.ok(tasks.some((t) => t.dueDate === ymd), 'tâche du jour');
    assert.ok(tasks.some((t) => t.dueDate > ymd), 'tâche à venir');
    assert.ok(tasks.some((t) => t.dueDate === ''), 'tâche sans échéance');
    const wonMonths = new Set(ds.deals.filter((d) => d.wonAt).map((d) => d.wonAt.slice(0, 7)));
    assert.ok(wonMonths.size >= 5);
    assert.ok(ds.deals.some((d) => d.wonAt && new Date(d.wonAt).getMonth() === today.getMonth() && new Date(d.wonAt).getFullYear() === today.getFullYear()), 'gagné ce mois');
    assert.ok(ds.deals.filter((d) => d.lostAt).length >= 2);
    assert.ok(ds.deals.some((d) => stageKinds[d.stageId] === 'open' && d.closeDate < ymd), 'affaire en retard');
    // cohérence won/lost ↔ étape
    for (const d of ds.deals) {
      const k = stageKinds[d.stageId];
      assert.equal(!!d.wonAt, k === 'won');
      assert.equal(!!d.lostAt, k === 'lost');
    }
  });

  test('Sample.dataset() : cohérence référentielle entre collections', () => {
    const win = makeWindow();
    for (const today of [new Date(2026, 11, 17), new Date(2027, 0, 1, 0, 5), new Date(2028, 1, 29, 23, 0)]) {
      const ds = plain(win.Sample.dataset(today));
      const ids = Object.fromEntries(Object.entries(ds).map(([k, v]) => [k, new Set(v.map((d) => d.id))]));
      const contactById = Object.fromEntries(ds.contacts.map((c) => [c.id, c]));
      for (const c of ds.contacts) assert.ok(c.companyId === null || ids.companies.has(c.companyId));
      for (const d of ds.deals) {
        assert.ok(ids.stages.has(d.stageId), 'stageId ' + d.stageId);
        assert.ok(d.companyId === null || ids.companies.has(d.companyId));
        assert.ok(d.contactId === null || ids.contacts.has(d.contactId));
        if (d.contactId && d.companyId) assert.equal(contactById[d.contactId].companyId, d.companyId, 'contact de la bonne entreprise');
        assert.ok(d.ownerId === null || ids.members.has(d.ownerId));
        d.labels.forEach((l) => assert.ok(ids.labels.has(l), 'label ' + l));
        const ckIds = d.checklist.map((c) => c.id);
        assert.equal(new Set(ckIds).size, ckIds.length);
      }
      for (const a of ds.activities) {
        assert.ok(a.dealId === null || ids.deals.has(a.dealId));
        assert.ok(a.companyId === null || ids.companies.has(a.companyId));
        assert.ok(a.contactId === null || ids.contacts.has(a.contactId));
        assert.ok(a.authorId === null || ids.members.has(a.authorId));
        assert.ok(a.dealId || a.companyId || a.contactId, 'activité rattachée');
      }
      // wonAt du mois courant même le 1er à 0 h 05
      assert.ok(ds.deals.some((d) => d.wonAt && new Date(d.wonAt).getMonth() === today.getMonth()));
      assert.ok(ds.deals.every((d) => !d.wonAt || new Date(d.wonAt) <= today));
    }
  });

  test('chargement des exemples en mode db : ids valides et rien d\'indéfini envoyé', async () => {
    const db = makeFakeDb();
    const win = makeWindow({ claude: makeClaude(db) });
    await win.Store.init();
    const ds = await loadDataset(win.Store, win.Sample);
    assert.equal(db.size('deals'), ds.deals.length);
    assert.equal(db.state.undefinedSeen, false);
    assert.equal(win.Store.status.readOnly, false);
    await win.Store.clearSample();
    assert.equal(db.size('deals'), 0);
    assert.equal(db.size('stages'), 0);
  });
});
