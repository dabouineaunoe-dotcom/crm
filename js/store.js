/*
 * Kirving CRM — couche de stockage (window.Store)
 *
 * Deux modes, une seule API (cf. docs/SPEC.md §4) :
 *  - « db »    : capacité `db` de l'artefact claude.ai (données partagées de l'équipe) ;
 *  - « local » : localStorage du navigateur (GitHub Pages, ouverture locale, ou repli).
 *
 * Classic script (pas d'ES module). Tout est encapsulé ; seul window.Store est exposé.
 */
(function (global) {
  'use strict';

  var COLLECTIONS = ['stages', 'deals', 'companies', 'contacts', 'activities', 'labels', 'members'];
  var META_KEYS = ['version', 'exportedAt', 'app'];
  var ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

  // Réglages internes (modifiables par les tests avant init()).
  var config = {
    storageKey: 'kirving-crm-v1',
    staleMs: 10000,        // minuteur « connexion lente »
    dbTimeoutMs: 20000,    // délai max pour claude.use('db') avant repli local
    userTimeoutMs: 4000,   // délai max pour claude.use('user') / user.can()
    retryMinMs: 300,       // nouvelle tentative unique sur `unavailable`
    retryMaxMs: 800,
    debounceMs: 150,       // écriture localStorage
    maxDocBytes: 256 * 1024
  };

  // ---------------------------------------------------------------------------
  // État interne
  // ---------------------------------------------------------------------------
  var mem = {};        // coll -> Map(id -> doc)   vue courante (serveur + écritures optimistes)
  var server = {};     // coll -> Map(id -> doc)   dernier état vu côté serveur (mode db)
  COLLECTIONS.forEach(function (c) { mem[c] = new Map(); server[c] = new Map(); });

  var serverMeta = new Map();  // 'coll/id' -> {seq, pending:boolean}
  var seq = 0;                 // compteur de réceptions de snapshot (mode db)

  var status = { mode: null, ready: false, readOnly: false, stale: false, error: null, fallback: false, persistent: true };

  var listeners = [];
  var statusListeners = [];
  var errorListeners = [];
  var readyWaiters = [];

  var batchDepth = 0;
  var batchEvents = [];

  var initPromise = null;
  var db = null;
  var ls = null;               // localStorage utilisable, sinon null

  // ---------------------------------------------------------------------------
  // Utilitaires
  // ---------------------------------------------------------------------------
  function clone(v) {
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  }

  function same(a, b) {
    if (a === b) return true;
    if (!a || !b) return false;
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function nowISO() { return new Date().toISOString(); }

  function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  function utf8Length(s) {
    var n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xD800 && c < 0xDC00) { n += 4; i++; }
      else n += 3;
    }
    return n;
  }

  function storeError(code, message, extra) {
    var e = new Error(message || code);
    e.code = code;
    if (extra) Object.keys(extra).forEach(function (k) { e[k] = extra[k]; });
    return e;
  }

  function errCode(err) {
    return (err && typeof err.code === 'string' && err.code) || 'unknown';
  }

  function delay(ms) {
    return new Promise(function (r) { setTimeout(r, ms); });
  }

  function withTimeout(p, ms, fallbackValue) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var t = setTimeout(function () { if (!done) { done = true; resolve(fallbackValue); } }, ms);
      Promise.resolve(p).then(function (v) {
        if (!done) { done = true; clearTimeout(t); resolve(v); }
      }, function (e) {
        if (!done) { done = true; clearTimeout(t); reject(e); }
      });
    });
  }

  var ALNUM = '0123456789abcdefghijklmnopqrstuvwxyz';
  function uid() {
    var rnd = '';
    var cryptoObj = global.crypto;
    if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
      var buf = new Uint8Array(8);
      cryptoObj.getRandomValues(buf);
      for (var i = 0; i < buf.length; i++) rnd += ALNUM.charAt(buf[i] % 36);
    } else {
      for (var j = 0; j < 8; j++) rnd += ALNUM.charAt(Math.floor(Math.random() * 36));
    }
    return Date.now().toString(36) + rnd;
  }

  function checkColl(coll) {
    if (COLLECTIONS.indexOf(coll) === -1) throw storeError('invalid_argument', 'Collection inconnue : ' + coll, { reason: 'shape' });
  }

  function checkId(id) {
    if (typeof id !== 'string' || !ID_RE.test(id)) throw storeError('invalid_argument', 'Identifiant invalide : ' + id, { reason: 'shape' });
  }

  /**
   * Construit le corps JSON pur d'un document (aucun `undefined`), avec id,
   * createdAt (conservé) et updatedAt.
   */
  function buildBody(coll, id, doc, existing, keepTimestamps) {
    var body = clone(doc);
    if (!isPlainObject(body)) throw storeError('invalid_argument', 'Document invalide', { reason: 'shape' });
    body.id = id;
    if (typeof body.createdAt !== 'string' || !body.createdAt) {
      body.createdAt = (existing && existing.createdAt) || nowISO();
    }
    if (!keepTimestamps || typeof body.updatedAt !== 'string' || !body.updatedAt) {
      body.updatedAt = nowISO();
    }
    var size = utf8Length(JSON.stringify(body));
    if (size > config.maxDocBytes) {
      throw storeError('invalid_argument', 'Document trop volumineux (' + Math.round(size / 1024) + ' Kio, max 256 Kio)', { reason: 'shape', coll: coll, id: id });
    }
    return body;
  }

  // ---------------------------------------------------------------------------
  // Notifications
  // ---------------------------------------------------------------------------
  function dispatch(evt) {
    listeners.slice().forEach(function (fn) {
      try { fn({ coll: evt.coll, ids: evt.ids.slice(), source: evt.source }); }
      catch (e) { if (global.console) console.error('[Store] listener', e); }
    });
  }

  function emit(coll, ids, source) {
    if (!ids || !ids.length) return;
    if (batchDepth > 0) { batchEvents.push({ coll: coll, ids: ids.slice(), source: source }); return; }
    dispatch({ coll: coll, ids: ids.slice(), source: source });
  }

  function flushBatch() {
    var events = batchEvents;
    batchEvents = [];
    var merged = new Map();
    events.forEach(function (e) {
      var k = e.coll + '|' + e.source;
      var m = merged.get(k);
      if (!m) { m = { coll: e.coll, source: e.source, ids: new Set() }; merged.set(k, m); }
      e.ids.forEach(function (id) { m.ids.add(id); });
    });
    merged.forEach(function (m) { dispatch({ coll: m.coll, ids: Array.from(m.ids), source: m.source }); });
  }

  function batch(fn) {
    batchDepth++;
    try { return fn(); }
    finally { if (--batchDepth === 0) flushBatch(); }
  }

  function statusCopy() {
    return {
      mode: status.mode, ready: status.ready, readOnly: status.readOnly, stale: status.stale,
      error: status.error, fallback: status.fallback, persistent: status.persistent
    };
  }

  function setStatus(patch) {
    var changed = false;
    Object.keys(patch).forEach(function (k) {
      if (status[k] !== patch[k]) { status[k] = patch[k]; changed = true; }
    });
    if (!changed) return;
    if (status.ready) {
      var w = readyWaiters; readyWaiters = [];
      w.forEach(function (fn) { fn(); });
    }
    var snap = statusCopy();
    statusListeners.slice().forEach(function (fn) {
      try { fn(snap); } catch (e) { if (global.console) console.error('[Store] status listener', e); }
    });
  }

  function emitError(err, extra) {
    var info = { code: errCode(err), message: (err && err.message) || String(err) };
    if (extra) Object.keys(extra).forEach(function (k) { info[k] = extra[k]; });
    errorListeners.slice().forEach(function (fn) {
      try { fn(info); } catch (e) { if (global.console) console.error('[Store] error listener', e); }
    });
  }

  // Applique un état (doc ou null) à la mémoire ; renvoie true si changement.
  function applyMem(coll, id, doc) {
    var cur = mem[coll].get(id);
    if (doc) {
      if (same(cur, doc)) return false;
      mem[coll].set(id, doc);
      return true;
    }
    if (cur === undefined) return false;
    mem[coll].delete(id);
    return true;
  }

  // ---------------------------------------------------------------------------
  // Mode local (localStorage)
  // ---------------------------------------------------------------------------
  var dirty = new Map();        // 'coll/id' -> {coll, id}
  var saveTimer = null;
  var saveWaiters = [];

  function emptyRaw() {
    var o = {};
    COLLECTIONS.forEach(function (c) { o[c] = {}; });
    return o;
  }

  function normalizeRaw(raw) {
    var out = emptyRaw();
    if (!isPlainObject(raw)) return out;
    COLLECTIONS.forEach(function (c) {
      var src = raw[c];
      if (!isPlainObject(src)) return;
      Object.keys(src).forEach(function (id) {
        var d = src[id];
        if (!isPlainObject(d) || !id) return;
        var doc = clone(d);
        doc.id = id;
        out[c][id] = doc;
      });
    });
    return out;
  }

  function readLS() {
    if (!ls) return null;
    try {
      var s = ls.getItem(config.storageKey);
      if (!s) return null;
      return normalizeRaw(JSON.parse(s));
    } catch (e) {
      return null;
    }
  }

  function isQuotaError(e) {
    if (!e) return false;
    return e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014 || e.code === 'quota_exceeded';
  }

  function scheduleLocalSave(coll, id) {
    dirty.set(coll + '/' + id, { coll: coll, id: id });
    return new Promise(function (resolve, reject) {
      saveWaiters.push({ resolve: resolve, reject: reject });
      if (!saveTimer) saveTimer = setTimeout(flushLocal, config.debounceMs);
    });
  }

  function flushLocal() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    var waiters = saveWaiters; saveWaiters = [];
    var keys = dirty; dirty = new Map();
    if (!ls) { waiters.forEach(function (w) { w.resolve(); }); return; }
    try {
      // Fusion avec l'état courant du stockage (un autre onglet a pu écrire).
      var base = readLS() || emptyRaw();
      keys.forEach(function (k) {
        var d = mem[k.coll].get(k.id);
        if (d) base[k.coll][k.id] = d; else delete base[k.coll][k.id];
      });
      ls.setItem(config.storageKey, JSON.stringify(base));
      waiters.forEach(function (w) { w.resolve(); });
    } catch (e) {
      // On garde les clés sales pour une prochaine tentative.
      keys.forEach(function (v, k) { if (!dirty.has(k)) dirty.set(k, v); });
      var err = isQuotaError(e)
        ? storeError('quota_exceeded', 'Espace de stockage du navigateur plein : les dernières modifications ne sont pas enregistrées.')
        : storeError('storage_error', 'Impossible d\'enregistrer dans ce navigateur.');
      emitError(err, { op: 'save' });
      waiters.forEach(function (w) { w.reject(err); });
    }
  }

  function onStorageEvent(e) {
    if (status.mode !== 'local' || !ls) return;
    if (e && e.key !== null && e.key !== undefined && e.key !== config.storageKey) return;
    var next = readLS() || emptyRaw();
    batch(function () {
      COLLECTIONS.forEach(function (c) {
        var changed = [];
        var incoming = next[c];
        mem[c].forEach(function (_d, id) {
          if (dirty.has(c + '/' + id)) return;
          if (!Object.prototype.hasOwnProperty.call(incoming, id)) { if (applyMem(c, id, null)) changed.push(id); }
        });
        Object.keys(incoming).forEach(function (id) {
          if (dirty.has(c + '/' + id)) return;
          if (applyMem(c, id, incoming[id])) changed.push(id);
        });
        emit(c, changed, 'remote');
      });
    });
  }

  function initLocal(fallback) {
    ls = null;
    try {
      var cand = global.localStorage;
      if (cand) {
        cand.getItem(config.storageKey); // peut lever (cookies bloqués, mode privé…)
        ls = cand;
      }
    } catch (e) { ls = null; }
    var raw = readLS();
    if (raw) {
      COLLECTIONS.forEach(function (c) {
        Object.keys(raw[c]).forEach(function (id) { mem[c].set(id, raw[c][id]); });
      });
    }
    if (typeof global.addEventListener === 'function') {
      global.addEventListener('storage', onStorageEvent);
      var flushNow = function () { if (saveTimer) flushLocal(); };
      global.addEventListener('pagehide', flushNow);
      global.addEventListener('beforeunload', flushNow);
    }
    setStatus({ mode: 'local', ready: true, stale: false, fallback: !!fallback, persistent: !!ls });
    var touched = COLLECTIONS.filter(function (c) { return mem[c].size > 0; });
    touched.forEach(function (c) { emit(c, Array.from(mem[c].keys()), 'remote'); });
  }

  // ---------------------------------------------------------------------------
  // Mode db (capacité de l'artefact)
  // ---------------------------------------------------------------------------
  var queues = new Map();     // 'coll/id' -> file d'écriture
  var readyColls = new Set();
  var deadColls = new Set();
  var unsubs = [];
  var staleTimer = null;
  var gateResolve = null;
  var gate = new Promise(function (r) { gateResolve = r; });

  function openGate() { if (gateResolve) { var r = gateResolve; gateResolve = null; r(); } }

  function clearStaleTimer() { if (staleTimer) { clearTimeout(staleTimer); staleTimer = null; } }

  function startStaleTimer() {
    clearStaleTimer();
    staleTimer = setTimeout(function () {
      staleTimer = null;
      if (!status.ready && !status.error && status.mode !== 'local') {
        setStatus({ stale: true });
        openGate();
      }
    }, config.staleMs);
  }

  function snapDocData(doc) {
    if (!doc || doc.exists === false) return null;
    var d = typeof doc.data === 'function' ? doc.data() : null;
    if (!isPlainObject(d)) return null;
    var out = clone(d);
    out.id = doc.id;
    return out;
  }

  // Enregistre l'état serveur d'un doc ; met la mémoire à jour sauf écriture locale en attente.
  function applyServer(coll, id, data, pendingFlag) {
    if (data) server[coll].set(id, data); else server[coll].delete(id);
    var key = coll + '/' + id;
    serverMeta.set(key, { seq: ++seq, pending: !!pendingFlag });
    if (queues.has(key)) return false; // on garde l'état optimiste local
    return applyMem(coll, id, data);
  }

  function onSnapshot(coll, snap) {
    if (deadColls.has(coll) || !snap) return;
    var changed = [];
    var changes = null;
    try { changes = typeof snap.docChanges === 'function' ? snap.docChanges() : null; } catch (e) { changes = null; }
    if (Array.isArray(changes)) {
      changes.forEach(function (ch) {
        if (!ch || !ch.doc) return;
        var id = ch.doc.id;
        var data = ch.type === 'removed' ? null : snapDocData(ch.doc);
        var pend = ch.doc.metadata && ch.doc.metadata.hasPendingWrites;
        if (applyServer(coll, id, data, pend)) changed.push(id);
      });
    } else {
      var docs = Array.isArray(snap.docs) ? snap.docs : [];
      var seen = new Set();
      docs.forEach(function (d) {
        if (!d) return;
        seen.add(d.id);
        var data = snapDocData(d);
        var cur = server[coll].get(d.id);
        if (same(cur, data)) return;
        if (applyServer(coll, d.id, data, d.metadata && d.metadata.hasPendingWrites)) changed.push(d.id);
      });
      Array.from(server[coll].keys()).forEach(function (id) {
        if (!seen.has(id) && applyServer(coll, id, null, false)) changed.push(id);
      });
    }
    emit(coll, changed, 'remote');

    var fromCache = snap.metadata ? snap.metadata.fromCache === true : false;
    if (!fromCache && !readyColls.has(coll)) {
      readyColls.add(coll);
      if (readyColls.size === COLLECTIONS.length) {
        clearStaleTimer();
        setStatus({ ready: true, stale: false });
        openGate();
      }
    }
  }

  function onListenError(coll, err) {
    if (deadColls.has(coll)) return;
    deadColls.add(coll);
    var code = errCode(err);
    clearStaleTimer();
    setStatus({ error: code, stale: false });
    emitError(err, { op: 'listen', coll: coll });
    openGate();
  }

  function subscribeAll() {
    COLLECTIONS.forEach(function (coll) {
      try {
        var unsub = db.collection(coll).onSnapshot(
          function (snap) {
            try { onSnapshot(coll, snap); }
            catch (e) { if (global.console) console.error('[Store] snapshot', e); }
          },
          function (err) { onListenError(coll, err); }
        );
        if (typeof unsub === 'function') unsubs.push(unsub);
      } catch (e) {
        onListenError(coll, e);
      }
    });
  }

  function sendOnce(coll, id, body) {
    return Promise.resolve().then(function () {
      var ref = db.collection(coll).doc(id);
      return body ? ref.set(body) : ref.delete();
    });
  }

  function sendWithRetry(coll, id, body) {
    return sendOnce(coll, id, body).catch(function (err) {
      if (errCode(err) !== 'unavailable') throw err;
      var wait = config.retryMinMs + Math.random() * (config.retryMaxMs - config.retryMinMs);
      return delay(wait).then(function () { return sendOnce(coll, id, body); });
    });
  }

  function becomeReadOnly() {
    if (!status.readOnly) setStatus({ readOnly: true });
  }

  function enqueueDb(coll, id, body) {
    var key = coll + '/' + id;
    var q = queues.get(key);
    if (!q) {
      q = { busy: false, hasNext: false, next: null, waiters: [], sentSeq: 0, lastOk: true };
      queues.set(key, q);
    }
    return new Promise(function (resolve, reject) {
      // Coalescence : seul le dernier état en attente sera envoyé.
      q.hasNext = true;
      q.next = body;
      q.waiters.push({ resolve: resolve, reject: reject });
      if (!q.busy) pump(coll, id, key, q);
    });
  }

  function pump(coll, id, key, q) {
    if (!q.hasNext) { drain(coll, id, key, q); return; }
    var body = q.next;
    var waiters = q.waiters;
    q.hasNext = false; q.next = null; q.waiters = [];
    if (status.readOnly) {
      var roErr = storeError('read_only', 'Lecture seule : modification non enregistrée.');
      waiters.forEach(function (w) { w.reject(roErr); });
      q.lastOk = false;
      pump(coll, id, key, q);
      return;
    }
    q.busy = true;
    q.sentSeq = seq;
    sendWithRetry(coll, id, body).then(function () {
      q.lastOk = true;
      waiters.forEach(function (w) { w.resolve(); });
    }, function (err) {
      q.lastOk = false;
      var code = errCode(err);
      if (code === 'invalid_argument') becomeReadOnly();
      var e = err && typeof err === 'object' ? err : storeError(code, String(err || code));
      if (!e.code) { try { e.code = code; } catch (x) { e = storeError(code, e.message); } }
      emitError(e, { op: body ? 'set' : 'delete', coll: coll, id: id });
      waiters.forEach(function (w) { w.reject(e); });
    }).then(function () {
      q.busy = false;
      pump(coll, id, key, q);
    });
  }

  function drain(coll, id, key, q) {
    q.busy = false;
    queues.delete(key);
    var srv = server[coll].get(id) || null;
    var changed = false;
    if (!q.lastOk) {
      // Échec définitif : on revient à l'état serveur connu.
      changed = applyMem(coll, id, srv);
    } else {
      var meta = serverMeta.get(key);
      if (meta && meta.seq > q.sentSeq && !meta.pending) changed = applyMem(coll, id, srv);
    }
    if (changed) emit(coll, [id], 'remote');
  }

  function checkPermission(claude) {
    return withTimeout(Promise.resolve().then(function () { return claude.use('user'); }), config.userTimeoutMs, null)
      .then(function (user) {
        if (!user || typeof user.can !== 'function') return null;
        return withTimeout(Promise.resolve().then(function () { return user.can('data.write'); }), config.userTimeoutMs, null);
      })
      .catch(function () { return null; });
  }

  // ---------------------------------------------------------------------------
  // Écriture commune
  // ---------------------------------------------------------------------------
  function guardWrite() {
    if (!status.mode) return storeError('not_ready', 'Store.init() n\'est pas terminé.');
    if (status.readOnly) return storeError('read_only', 'Lecture seule : modification non enregistrée.');
    return null;
  }

  // body = document complet, ou null pour supprimer. Mémoire + notification immédiates.
  function commit(coll, id, body) {
    var changed = applyMem(coll, id, body);
    if (changed) emit(coll, [id], 'local');
    if (status.mode === 'db') return enqueueDb(coll, id, body);
    return scheduleLocalSave(coll, id);
  }

  function put(coll, doc) {
    var g = guardWrite();
    if (g) return Promise.reject(g);
    try {
      checkColl(coll);
      if (!isPlainObject(doc)) throw storeError('invalid_argument', 'Document invalide', { reason: 'shape' });
      var id = doc.id == null || doc.id === '' ? uid() : doc.id;
      checkId(id);
      var body = buildBody(coll, id, doc, mem[coll].get(id), false);
      return commit(coll, id, body).then(function () { return clone(body); });
    } catch (e) {
      return Promise.reject(e);
    }
  }

  function patch(coll, id, partial) {
    var g = guardWrite();
    if (g) return Promise.reject(g);
    try {
      checkColl(coll);
      checkId(id);
      var cur = mem[coll].get(id);
      if (!cur) throw storeError('not_found', 'Document introuvable : ' + coll + '/' + id);
      var merged = clone(cur);
      if (partial) Object.keys(partial).forEach(function (k) { merged[k] = partial[k]; });
      merged.createdAt = cur.createdAt;
      var body = buildBody(coll, id, merged, cur, false);
      return commit(coll, id, body).then(function () { return clone(body); });
    } catch (e) {
      return Promise.reject(e);
    }
  }

  function remove(coll, id) {
    var g = guardWrite();
    if (g) return Promise.reject(g);
    try {
      checkColl(coll);
      checkId(id);
    } catch (e) {
      return Promise.reject(e);
    }
    if (!mem[coll].has(id) && !queues.has(coll + '/' + id)) return Promise.resolve();
    return commit(coll, id, null).then(function () { return undefined; });
  }

  // ---------------------------------------------------------------------------
  // Lecture
  // ---------------------------------------------------------------------------
  function all(coll) {
    if (!mem[coll]) return [];
    var out = [];
    mem[coll].forEach(function (d) { out.push(clone(d)); });
    return out;
  }

  function get(coll, id) {
    if (!mem[coll]) return undefined;
    var d = mem[coll].get(id);
    return d ? clone(d) : undefined;
  }

  // ---------------------------------------------------------------------------
  // Export / import / données d'exemple
  // ---------------------------------------------------------------------------
  function exportJSON() {
    var out = { version: 1, exportedAt: nowISO(), app: 'kirving-crm' };
    COLLECTIONS.forEach(function (c) { out[c] = all(c); });
    return out;
  }

  function validateImport(obj) {
    if (typeof obj === 'string') {
      try { obj = JSON.parse(obj); }
      catch (e) { throw storeError('invalid_import', 'Fichier JSON illisible.'); }
    }
    if (!isPlainObject(obj)) throw storeError('invalid_import', 'Le fichier doit contenir un objet JSON.');
    if (obj.version !== undefined && obj.version !== 1) throw storeError('invalid_import', 'Version d\'export non prise en charge : ' + obj.version);
    var found = 0;
    Object.keys(obj).forEach(function (k) {
      if (META_KEYS.indexOf(k) !== -1) return;
      if (COLLECTIONS.indexOf(k) === -1) throw storeError('invalid_import', 'Collection inconnue : « ' + k + ' ».');
      if (!Array.isArray(obj[k])) throw storeError('invalid_import', 'La collection « ' + k + ' » doit être un tableau.');
      obj[k].forEach(function (d, i) {
        if (!isPlainObject(d)) throw storeError('invalid_import', k + '[' + i + '] n\'est pas un objet.');
        if (typeof d.id !== 'string' || !ID_RE.test(d.id)) throw storeError('invalid_import', k + '[' + i + '] : identifiant manquant ou invalide.');
      });
      found++;
    });
    if (!found) throw storeError('invalid_import', 'Aucune collection reconnue dans le fichier.');
    return obj;
  }

  function importJSON(obj, opts) {
    var g = guardWrite();
    if (g) return Promise.reject(g);
    var replace = !!(opts && opts.replace);
    var plan = [];   // {coll, id, body|null}
    var stats = { written: 0, removed: 0, unchanged: 0 };
    try {
      var data = validateImport(obj);
      COLLECTIONS.forEach(function (c) {
        var list = Array.isArray(data[c]) ? data[c] : [];
        var keep = new Set();
        list.forEach(function (d) {
          keep.add(d.id);
          var cur = mem[c].get(d.id);
          var body = buildBody(c, d.id, d, cur, true);
          if (same(cur, body)) { stats.unchanged++; return; }
          plan.push({ coll: c, id: d.id, body: body });
        });
        if (replace) {
          mem[c].forEach(function (_d, id) {
            if (!keep.has(id)) plan.unshift({ coll: c, id: id, body: null });
          });
        }
      });
    } catch (e) {
      return Promise.reject(e);
    }
    var promises = [];
    batch(function () {
      plan.forEach(function (p) {
        if (p.body) stats.written++; else stats.removed++;
        promises.push(commit(p.coll, p.id, p.body));
      });
    });
    return Promise.all(promises).then(function () { return stats; });
  }

  /**
   * Supprime tous les docs `sample:true`. Les étapes/étiquettes/membres d'exemple
   * encore référencés par des données réelles sont conservés (et perdent le drapeau
   * sample) ; les références vers des entreprises/contacts/affaires supprimés
   * passent à null.
   */
  function clearSample() {
    var g = guardWrite();
    if (g) return Promise.reject(g);
    var sampleIds = {};
    COLLECTIONS.forEach(function (c) {
      sampleIds[c] = new Set();
      mem[c].forEach(function (d, id) { if (d.sample === true) sampleIds[c].add(id); });
    });
    var realDeals = [], realActs = [], realContacts = [];
    mem.deals.forEach(function (d) { if (d.sample !== true) realDeals.push(d); });
    mem.activities.forEach(function (d) { if (d.sample !== true) realActs.push(d); });
    mem.contacts.forEach(function (d) { if (d.sample !== true) realContacts.push(d); });

    var keep = { stages: new Set(), labels: new Set(), members: new Set() };
    realDeals.forEach(function (d) {
      if (d.stageId && sampleIds.stages.has(d.stageId)) keep.stages.add(d.stageId);
      if (Array.isArray(d.labels)) d.labels.forEach(function (l) { if (sampleIds.labels.has(l)) keep.labels.add(l); });
      if (d.ownerId && sampleIds.members.has(d.ownerId)) keep.members.add(d.ownerId);
    });
    realActs.forEach(function (a) {
      if (a.authorId && sampleIds.members.has(a.authorId)) keep.members.add(a.authorId);
    });

    var plan = [];
    var result = { removed: 0, kept: 0, relinked: 0 };
    try {
      COLLECTIONS.forEach(function (c) {
        sampleIds[c].forEach(function (id) {
          if (keep[c] && keep[c].has(id)) {
            var d = clone(mem[c].get(id));
            delete d.sample;
            plan.push({ coll: c, id: id, body: buildBody(c, id, d, d, false) });
            result.kept++;
          } else {
            plan.push({ coll: c, id: id, body: null });
            result.removed++;
          }
        });
      });
      var relink = function (coll, list, fields) {
        list.forEach(function (d) {
          var changed = false;
          var copy = clone(d);
          fields.forEach(function (f) {
            if (copy[f[0]] && sampleIds[f[1]].has(copy[f[0]])) { copy[f[0]] = null; changed = true; }
          });
          if (changed) { plan.push({ coll: coll, id: d.id, body: buildBody(coll, d.id, copy, d, false) }); result.relinked++; }
        });
      };
      relink('deals', realDeals, [['companyId', 'companies'], ['contactId', 'contacts']]);
      relink('contacts', realContacts, [['companyId', 'companies']]);
      relink('activities', realActs, [['dealId', 'deals'], ['companyId', 'companies'], ['contactId', 'contacts']]);
    } catch (e) {
      return Promise.reject(e);
    }
    var promises = [];
    batch(function () {
      plan.forEach(function (p) { promises.push(commit(p.coll, p.id, p.body)); });
    });
    return Promise.all(promises).then(function () { return result; });
  }

  function hasSample() {
    return COLLECTIONS.some(function (c) {
      var found = false;
      mem[c].forEach(function (d) { if (d.sample === true) found = true; });
      return found;
    });
  }

  // Attend que les écritures en attente soient faites (local : force l'écriture).
  function flush() {
    if (status.mode === 'local') {
      if (!saveTimer && !saveWaiters.length) return Promise.resolve();
      var p = new Promise(function (resolve, reject) { saveWaiters.push({ resolve: resolve, reject: reject }); });
      flushLocal();
      return p;
    }
    if (status.mode === 'db') {
      if (!queues.size) return Promise.resolve();
      return new Promise(function (resolve) {
        (function check() { if (!queues.size) resolve(); else setTimeout(check, 20); })();
      });
    }
    return Promise.resolve();
  }

  // ---------------------------------------------------------------------------
  // init
  // ---------------------------------------------------------------------------
  function result() { return { mode: status.mode, readOnly: status.readOnly }; }

  function init() {
    if (initPromise) return initPromise;
    initPromise = new Promise(function (r) { setTimeout(r, 0); }).then(function () {
      var claude = global.claude;
      if (!claude || typeof claude.use !== 'function') {
        initLocal(false);
        return result();
      }
      startStaleTimer();
      var permP = checkPermission(claude);
      var dbP = withTimeout(Promise.resolve().then(function () { return claude.use('db'); }), config.dbTimeoutMs, null)
        .catch(function () { return null; });
      return dbP.then(function (handle) {
        if (!handle || typeof handle.collection !== 'function') {
          clearStaleTimer();
          setStatus({ stale: false });
          initLocal(true);
          return result();
        }
        db = handle;
        setStatus({ mode: 'db', persistent: true, fallback: false });
        subscribeAll();
        return permP.then(function (can) {
          if (can === false) becomeReadOnly();
          return gate;
        }).then(result);
      });
    });
    return initPromise;
  }

  function whenReady() {
    if (status.ready) return Promise.resolve(statusCopy());
    return new Promise(function (resolve) { readyWaiters.push(function () { resolve(statusCopy()); }); });
  }

  // ---------------------------------------------------------------------------
  // API publique
  // ---------------------------------------------------------------------------
  var Store = {
    COLLECTIONS: COLLECTIONS.slice(),
    init: init,
    all: all,
    get: get,
    put: put,
    patch: patch,
    remove: remove,
    on: function (fn) {
      if (typeof fn !== 'function') return function () {};
      listeners.push(fn);
      return function () { var i = listeners.indexOf(fn); if (i !== -1) listeners.splice(i, 1); };
    },
    onStatus: function (fn) {
      if (typeof fn !== 'function') return function () {};
      statusListeners.push(fn);
      return function () { var i = statusListeners.indexOf(fn); if (i !== -1) statusListeners.splice(i, 1); };
    },
    onError: function (fn) {
      if (typeof fn !== 'function') return function () {};
      errorListeners.push(fn);
      return function () { var i = errorListeners.indexOf(fn); if (i !== -1) errorListeners.splice(i, 1); };
    },
    exportJSON: exportJSON,
    importJSON: importJSON,
    clearSample: clearSample,
    hasSample: hasSample,
    batch: batch,
    uid: uid,
    flush: flush,
    whenReady: whenReady,
    _config: config
  };
  Object.defineProperty(Store, 'status', { enumerable: true, get: statusCopy });
  Object.freeze(Store.COLLECTIONS);

  global.Store = Store;
})(typeof window !== 'undefined' ? window : this);
