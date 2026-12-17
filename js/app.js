/* Kirving CRM — logique applicative (vanilla JS, sans build).
 * Référence : docs/SPEC.md (§5 fonctionnalités, §6 contrat DOM).
 * Dépend de window.Store (js/store.js) et, facultativement, de window.Sample (js/sample.js).
 */
(function () {
  'use strict';

  /* =====================================================================
   * 1. UTILITAIRES
   * ===================================================================== */

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  /** Échappe une valeur pour l'insérer dans du HTML (texte ou attribut). */
  function esc(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/[&<>"']/g, (c) => ESC_MAP[c]);
  }
  function cssEsc(v) {
    return (window.CSS && CSS.escape) ? CSS.escape(String(v)) : String(v).replace(/["\\\]]/g, '\\$&');
  }
  function icon(name) {
    return '<svg class="icon" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
  }
  function fallbackUid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
  function uid() {
    try { if (window.Store && typeof Store.uid === 'function') return Store.uid(); } catch (e) { /* ignore */ }
    return fallbackUid();
  }
  function clone(o) {
    return o == null ? o : JSON.parse(JSON.stringify(o));
  }
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  function num(v, d) {
    const n = typeof v === 'number' ? v : parseFloat(String(v == null ? '' : v).replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : (d === undefined ? 0 : d);
  }
  function norm(s) {
    return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }
  function debounce(fn, ms) {
    let t = 0;
    const d = function (...args) { clearTimeout(t); t = setTimeout(() => fn.apply(this, args), ms); };
    d.cancel = () => clearTimeout(t);
    return d;
  }
  function isHttps(url) { return /^https:\/\/[^\s"'<>]+$/i.test(String(url || '').trim()); }

  /* ---------- Nombres et dates (fr-FR, dates locales) ---------- */
  const NF_EUR = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const NF_INT = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
  const NF_PCT = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 0 });
  const DF_DAY = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
  const DF_SHORT = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
  const DF_MONTH = new Intl.DateTimeFormat('fr-FR', { month: 'short' });
  const DF_MONTH_LONG = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
  const DF_FULL = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeStyle: 'short' });

  function money(n) { return NF_EUR.format(num(n)); }
  function moneyShort(n) {
    n = num(n);
    if (Math.abs(n) >= 1e6) return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(n / 1e6) + ' M€';
    if (Math.abs(n) >= 1e3) return NF_INT.format(Math.round(n / 1e3)) + ' k€';
    return NF_INT.format(n) + ' €';
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  /** Date locale → 'YYYY-MM-DD' (jamais toISOString pour une date seule). */
  function ymd(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function todayYMD() { return ymd(new Date()); }
  /** 'YYYY-MM-DD' → Date locale à minuit ; null si invalide. */
  function parseYMD(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return isNaN(d) ? null : d;
  }
  function parseAny(v) {
    if (!v) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return parseYMD(v);
    const d = new Date(v);
    return isNaN(d) ? null : d;
  }
  function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  /** Nombre de jours calendaires entre aujourd'hui et la date 'YYYY-MM-DD' (négatif = passé). */
  function daysFromToday(s) {
    const d = parseYMD(s);
    if (!d) return null;
    return Math.round((d - startOfDay(new Date())) / 86400000);
  }
  function fmtDate(s) { const d = parseAny(s); return d ? DF_DAY.format(d) : ''; }
  function fmtDateShort(s) {
    const d = parseAny(s);
    if (!d) return '';
    return d.getFullYear() === new Date().getFullYear() ? DF_SHORT.format(d) : DF_DAY.format(d);
  }
  function fmtFull(s) { const d = parseAny(s); return d ? DF_FULL.format(d) : ''; }
  /** Date relative : « à l'instant », « il y a 2 h », « dans 3 j »… */
  function relTime(v) {
    const d = parseAny(v);
    if (!d) return '';
    const diff = (d.getTime() - Date.now()) / 1000; // >0 futur
    const a = Math.abs(diff);
    const fut = diff > 0;
    const w = (s) => (fut ? 'dans ' : 'il y a ') + s;
    if (a < 45) return "à l'instant";
    if (a < 3600) return w(Math.max(1, Math.round(a / 60)) + ' min');
    if (a < 86400) return w(Math.round(a / 3600) + ' h');
    if (a < 86400 * 30) return w(Math.round(a / 86400) + ' j');
    return 'le ' + DF_DAY.format(d);
  }
  /** Échéance relative d'une date seule : « aujourd'hui », « demain », « dans 3 j », « en retard de 2 j ». */
  function relDay(s) {
    const n = daysFromToday(s);
    if (n === null) return '';
    if (n === 0) return "aujourd'hui";
    if (n === 1) return 'demain';
    if (n === -1) return 'hier';
    if (n > 1 && n <= 30) return 'dans ' + n + ' j';
    if (n < -1 && n >= -30) return 'il y a ' + (-n) + ' j';
    return fmtDate(s);
  }
  function plural(n, one, many) { return NF_INT.format(n) + ' ' + (Math.abs(n) >= 2 ? many : one); }
  function isoNow() { return new Date().toISOString(); }
  function sameMonth(d, ref) { return d && d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth(); }

  /* =====================================================================
   * 2. CONSTANTES MÉTIER
   * ===================================================================== */

  const VIEWS = ['pipeline', 'entreprises', 'contacts', 'activites', 'tableau-de-bord', 'reglages'];
  const COLLS = ['stages', 'deals', 'companies', 'contacts', 'activities', 'labels', 'members'];
  const OFFERS = ['PLM/GED (Audros)', 'Applications métiers', 'IA & automatisation', 'TMA & support', 'Formation', 'Conseil'];
  const SOURCES = ['Client existant', 'Partenaire Visiativ', 'Bouche-à-oreille', 'Salon', 'Site web', 'Prospection'];
  const LOST_REASONS = ['Prix', 'Concurrent', 'Pas de budget', 'Projet abandonné', 'Sans suite', 'Autre'];
  const STAGE_COLORS = ['slate', 'blue', 'sky', 'orange', 'ink', 'teal', 'green', 'red'];
  const COLOR_NAMES = { slate: 'Ardoise', blue: 'Bleu', sky: 'Ciel', orange: 'Orange', ink: 'Encre', teal: 'Sarcelle', green: 'Vert', red: 'Rouge' };
  const KINDS = { open: 'En cours', won: 'Gagné', lost: 'Perdu' };
  const PRIOS = { low: 'Basse', normal: 'Normale', high: 'Haute' };
  const STATUSES = { prospect: 'Prospect', client: 'Client', partenaire: 'Partenaire', inactif: 'Inactif' };
  const SIZES = ['1-10', '11-50', '51-250', '251-1000', '1000+'];
  const ACT_TYPES = { note: 'Note', appel: 'Appel', email: 'E-mail', reunion: 'Réunion', tache: 'Tâche' };
  const ACT_ICONS = { note: 'note', appel: 'phone', email: 'mail', reunion: 'meeting', tache: 'task' };
  const SYNC_LABELS = { loading: 'Connexion…', db: 'Partagé · à jour', local: 'Ce navigateur', readonly: 'Lecture seule', stale: 'Hors ligne ?', error: 'Erreur' };
  const BAR_COLORS = ['blue', 'sky', 'teal', 'green', 'ink', 'slate', 'orange'];

  /** Valeurs par défaut si window.Sample est absent (§2). */
  function builtinDefaults() {
    const st = [
      ['Prospect', 'open', 10, 'slate'], ['Qualification', 'open', 25, 'blue'], ['Proposition envoyée', 'open', 50, 'sky'],
      ['Négociation', 'open', 75, 'orange'], ['Gagné', 'won', 100, 'green'], ['Perdu', 'lost', 0, 'red']
    ].map((s, i) => ({ id: uid(), name: s[0], kind: s[1], probability: s[2], color: s[3], order: i + 1, wipLimit: null }));
    const lb = [['Audros V2026', '#3172E1'], ['Stratégique', '#F46617'], ['Récurrent', '#0F9D58'], ["Appel d'offres", '#232931'], ['Urgent', '#D93025'], ['Partenaire', '#0E9AA7']]
      .map((l) => ({ id: uid(), name: l[0], color: l[1] }));
    return { stages: st, labels: lb, members: [{ id: uid(), name: 'Moi', initials: 'MO', color: '#3172E1' }] };
  }

  /* =====================================================================
   * 3. ÉTAT
   * ===================================================================== */

  const PREFS_KEY = 'kirving-crm-prefs';
  const DEFAULT_FILTERS = { q: '', owner: '', label: '', offer: '', late: false, mine: false, archived: false };
  // Fonds du tableau (façon Trello) : photos Kirving + aplats. Préférence propre au navigateur.
  const BGS = [
    { id: 'sommet', name: 'Sommet', photo: true },
    { id: 'cimes', name: 'Cimes', photo: true },
    { id: 'lac', name: 'Lac', photo: true },
    { id: 'kirving', name: 'Le K', photo: true },
    { id: 'fleurs', name: 'Myosotis', photo: true },
    { id: 'bleu', name: 'Bleu Kirving', photo: false },
    { id: 'nuit', name: 'Nuit', photo: false },
    { id: 'ardoise', name: 'Ardoise', photo: false }
  ];
  const BG_IDS = BGS.map((b) => b.id);

  const S = {
    view: 'pipeline',
    started: false,
    prefs: { meId: null, filters: Object.assign({}, DEFAULT_FILTERS), lastView: 'pipeline', actMine: false, actType: '', bg: 'sommet' },
    companies: { q: '', status: '', sort: 'name', dir: 1 },
    contacts: { q: '', sort: 'name', dir: 1 },
    openDealId: null,
    drafts: { composer: {}, quickAdd: {}, quickAddOpen: null, addColumnOpen: false, addColumn: '', task: '' },
    newDealInline: null, // 'company' | 'contact' : mini-formulaire inline de la fiche
    composerType: {}, // dealId → type
    drawerComposer: {}, // key → {type, text}
    drag: null,
    renderPending: false,
    flashId: null,
    focusDealAfterRender: null,
    downloader: undefined, // undefined = inconnu, null = indisponible, objet = capacité
    lastStatus: {}
  };

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (!raw) return;
      const p = JSON.parse(raw);
      if (p && typeof p === 'object') {
        S.prefs.meId = typeof p.meId === 'string' ? p.meId : null;
        S.prefs.filters = Object.assign({}, DEFAULT_FILTERS, p.filters || {});
        S.prefs.lastView = VIEWS.includes(p.lastView) ? p.lastView : 'pipeline';
        S.prefs.actMine = !!p.actMine;
        S.prefs.actType = typeof p.actType === 'string' ? p.actType : '';
        S.prefs.bg = BG_IDS.includes(p.bg) ? p.bg : 'sommet';
      }
    } catch (e) { /* prefs indisponibles : valeurs par défaut */ }
  }
  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(S.prefs)); } catch (e) { /* ignore */ }
  }
  function applyBg() {
    const app = document.getElementById('app');
    if (app) app.dataset.bg = BG_IDS.includes(S.prefs.bg) ? S.prefs.bg : 'sommet';
  }
  function bgPickerHTML() {
    return '<h2 class="panel-title">Fond du tableau</h2><p class="muted">Comme sur Trello, choisissez le décor de votre pipeline. Ce choix est mémorisé dans ce navigateur.</p>' +
      '<div class="bg-picker" role="radiogroup" aria-label="Fond du tableau">' + BGS.map((b) => {
        const on = S.prefs.bg === b.id;
        return '<button class="bg-option" type="button" role="radio" aria-checked="' + on + '" data-action="set-bg" data-bg="' + b.id + '" data-fk="bg-' + b.id + '"><span class="bg-swatch"></span><span class="bg-name">' + esc(b.name) + '</span></button>';
      }).join('') + '</div>';
  }

  function storeOk() { return !!(window.Store && typeof Store.all === 'function'); }
  function status() { return (storeOk() && Store.status) || { mode: 'local', ready: false, readOnly: false, stale: false, error: null }; }
  function READY() { return !!status().ready; }
  function RO() { return !!status().readOnly; }
  function canEdit() { return READY() && !RO(); }

  /* =====================================================================
   * 4. ACCÈS AUX DONNÉES (cache invalidé à chaque changement)
   * ===================================================================== */

  let dataVer = 0;
  let cache = null;

  function all(coll) {
    if (!storeOk()) return [];
    try { return Store.all(coll) || []; } catch (e) { return []; }
  }

  /** Vue dérivée de toutes les collections, recalculée à la demande. */
  function DB() {
    if (cache && cache.ver === dataVer) return cache;
    const c = { ver: dataVer };
    COLLS.forEach((k) => { c[k] = all(k); });
    c.stages.sort((a, b) => num(a.order) - num(b.order));
    c.deals.forEach((d) => {
      if (!Array.isArray(d.labels)) d.labels = [];
      if (!Array.isArray(d.checklist)) d.checklist = [];
      d.amount = num(d.amount);
    });
    c.members.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'fr'));
    const map = (arr) => { const m = new Map(); arr.forEach((x) => m.set(x.id, x)); return m; };
    c.stageById = map(c.stages);
    c.dealById = map(c.deals);
    c.companyById = map(c.companies);
    c.contactById = map(c.contacts);
    c.labelById = map(c.labels);
    c.memberById = map(c.members);
    c.actsByDeal = new Map();
    c.activities.forEach((a) => {
      if (a.dealId) {
        if (!c.actsByDeal.has(a.dealId)) c.actsByDeal.set(a.dealId, []);
        c.actsByDeal.get(a.dealId).push(a);
      }
    });
    c.hasSample = COLLS.some((k) => c[k].some((x) => x && x.sample));
    cache = c;
    return c;
  }
  function touch() { dataVer++; }

  function stageOf(deal, db) { db = db || DB(); return deal ? db.stageById.get(deal.stageId) : undefined; }
  function kindOf(deal, db) { const s = stageOf(deal, db); return s ? (s.kind || 'open') : 'open'; }
  function effProb(deal, db) {
    if (deal && deal.probability !== null && deal.probability !== undefined && deal.probability !== '') return num(deal.probability);
    const s = stageOf(deal, db);
    return s ? num(s.probability) : 0;
  }
  function weighted(deal, db) { return num(deal.amount) * effProb(deal, db) / 100; }
  function isOverdue(deal, db) {
    if (!deal.closeDate || kindOf(deal, db) !== 'open') return false;
    const n = daysFromToday(deal.closeDate);
    return n !== null && n < 0;
  }
  function isSoon(deal, db) {
    if (!deal.closeDate || kindOf(deal, db) !== 'open') return false;
    const n = daysFromToday(deal.closeDate);
    return n !== null && n >= 0 && n <= 7;
  }
  function companyName(id, db) { const c = (db || DB()).companyById.get(id); return c ? (c.name || 'Sans nom') : ''; }
  function contactName(c) { return c ? ([c.firstName, c.lastName].filter(Boolean).join(' ') || 'Sans nom') : ''; }
  function memberShort(m) {
    if (!m) return '';
    const parts = String(m.name || '').trim().split(/\s+/);
    return parts.length > 1 ? parts[0] + ' ' + parts[parts.length - 1].charAt(0) + '.' : (m.name || '');
  }
  function initials(name) {
    const p = String(name || '').trim().split(/\s+/).filter(Boolean);
    return ((p[0] || '?').charAt(0) + (p.length > 1 ? p[p.length - 1].charAt(0) : (p[0] || '').charAt(1) || '')).toUpperCase();
  }
  function avatar(m, size) {
    if (!m) return '';
    return '<span class="avatar' + (size ? ' avatar-' + size : '') + '" style="--av:' + esc(safeColor(m.color)) + '" title="' + esc(m.name) + '">' + esc(m.initials || initials(m.name)) + '</span>';
  }
  function safeColor(c) { return /^#[0-9a-fA-F]{3,8}$/.test(String(c || '')) ? c : '#64748B'; }
  function stageVar(s) { return 'var(--st-' + (STAGE_COLORS.includes(s && s.color) ? s.color : 'slate') + ')'; }
  function openStages(db) { return (db || DB()).stages.filter((s) => (s.kind || 'open') === 'open'); }
  function firstStageOfKind(kind, db) { return (db || DB()).stages.find((s) => (s.kind || 'open') === kind); }
  function dealsInStage(stageId, db, includeArchived) {
    return (db || DB()).deals.filter((d) => d.stageId === stageId && (includeArchived || !d.archived)).sort((a, b) => num(a.order) - num(b.order));
  }

  /* =====================================================================
   * 5. MUTATIONS (écritures via Store, erreurs → toast)
   * ===================================================================== */

  /** Message utilisateur pour une erreur d'écriture (rejet de promesse ou Store.onError). */
  function onWriteError(err) {
    const code = String((err && err.code) || '');
    const msg = String((err && err.message) || err || '');
    let text;
    if (code === 'quota_exceeded' || /quota/i.test(msg)) text = "Espace de stockage plein : les dernières modifications ne sont pas enregistrées. Exportez puis supprimez des données.";
    else if (code === 'read_only') text = 'Lecture seule : modification non enregistrée.';
    else if (code === 'not_ready') text = 'Les données ne sont pas encore chargées. Réessayez dans un instant.';
    else if (code === 'invalid_import') text = msg || 'Fichier d\'import invalide.';
    else if (code === 'not_found') text = 'Cet élément n\'existe plus (supprimé entre-temps ?).';
    else if (code === 'invalid_argument') text = 'Modification refusée par le stockage.';
    else if (code === 'unavailable') text = 'Connexion indisponible : la modification n\'a pas été enregistrée.';
    else text = "L'enregistrement a échoué" + (msg ? ' : ' + msg : '.');
    toast(text, { error: true });
    if (window.console && code !== 'read_only') console.warn('[Kirving CRM] écriture refusée', err);
  }
  function guard(p) {
    touch();
    return Promise.resolve(p).catch((e) => { onWriteError(e); throw e; });
  }
  function put(coll, doc) { if (!canEdit()) return Promise.reject(new Error('read-only')); return guard(Store.put(coll, doc)).catch(() => {}); }
  function patch(coll, id, partial) { if (!canEdit()) return Promise.reject(new Error('read-only')); return guard(Store.patch(coll, id, partial)).catch(() => {}); }
  function remove(coll, id) { if (!canEdit()) return Promise.reject(new Error('read-only')); return guard(Store.remove(coll, id)).catch(() => {}); }
  /** Écritures multiples, groupées si Store.batch existe. */
  async function writeMany(fn) {
    if (!canEdit()) return;
    try {
      if (typeof Store.batch === 'function') await Store.batch(fn);
      else await fn();
    } catch (e) { onWriteError(e); }
    touch();
  }
  function putRaw(coll, doc) { touch(); return Store.put(coll, doc); }
  function patchRaw(coll, id, partial) { touch(); return Store.patch(coll, id, partial); }
  function removeRaw(coll, id) { touch(); return Store.remove(coll, id); }

  function newDeal(fields) {
    return Object.assign({
      id: uid(), title: 'Nouvelle affaire', stageId: null, order: 1, companyId: null, contactId: null, amount: 0,
      probability: null, closeDate: '', ownerId: S.prefs.meId && DB().memberById.has(S.prefs.meId) ? S.prefs.meId : null,
      labels: [], offer: '', source: '', priority: 'normal', description: '', checklist: [], archived: false,
      wonAt: null, lostAt: null, lostReason: ''
    }, fields || {});
  }

  /** Champs de clôture à poser quand une affaire arrive dans une étape (§3). */
  function outcomeFields(deal, toStage, lostReason) {
    const kind = (toStage && toStage.kind) || 'open';
    if (kind === 'won') return { wonAt: deal.wonAt && kindOf(deal) === 'won' ? deal.wonAt : isoNow(), lostAt: null, lostReason: '' };
    if (kind === 'lost') return { lostAt: deal.lostAt && kindOf(deal) === 'lost' ? deal.lostAt : isoNow(), wonAt: null, lostReason: lostReason != null ? lostReason : (deal.lostReason || '') };
    return { wonAt: null, lostAt: null, lostReason: '' };
  }

  /** Ordre entre deux voisins (null = bord). */
  function midOrder(prev, next) {
    if (prev == null && next == null) return 1;
    if (prev == null) return next - 1;
    if (next == null) return prev + 1;
    return (prev + next) / 2;
  }

  /**
   * Déplace une affaire (glisser-déposer, clavier, select d'étape, boutons gagné/perdu).
   * opts : {beforeId, afterId} voisins visibles autour de la position, ou index:'end'|'start'.
   * Applique les règles won/lost, la renumérotation et pousse une entrée d'annulation.
   */
  async function moveDeal(dealId, toStageId, opts) {
    opts = opts || {};
    if (!canEdit()) return false;
    const db = DB();
    const deal = db.dealById.get(dealId);
    const to = db.stageById.get(toStageId);
    if (!deal || !to) return false;
    const stageChanged = deal.stageId !== toStageId;
    let lostReason = null;
    if (stageChanged && to.kind === 'lost' && !opts.lostReason) {
      lostReason = await askLostReason(deal);
      if (lostReason === null) return false;
    } else if (opts.lostReason) lostReason = opts.lostReason;

    // Ordre cible
    const col = dealsInStage(toStageId, DB(), true).filter((d) => d.id !== dealId);
    let prevO = null, nextO = null, insertIdx = col.length;
    if (opts.afterId || opts.beforeId) {
      const ai = opts.afterId ? col.findIndex((d) => d.id === opts.afterId) : -1;
      const bi = opts.beforeId ? col.findIndex((d) => d.id === opts.beforeId) : -1;
      if (ai >= 0) { insertIdx = ai + 1; prevO = num(col[ai].order); nextO = col[ai + 1] ? num(col[ai + 1].order) : null; }
      else if (bi >= 0) { insertIdx = bi; nextO = num(col[bi].order); prevO = col[bi - 1] ? num(col[bi - 1].order) : null; }
      if (ai >= 0 && bi >= 0) { insertIdx = bi; prevO = num(col[ai].order); nextO = num(col[bi].order); }
    } else if (opts.index === 'start') {
      insertIdx = 0; nextO = col[0] ? num(col[0].order) : null;
    } else {
      insertIdx = col.length; prevO = col.length ? num(col[col.length - 1].order) : null;
    }
    let order = midOrder(prevO, nextO);
    const before = { stageId: deal.stageId, order: deal.order, wonAt: deal.wonAt || null, lostAt: deal.lostAt || null, lostReason: deal.lostReason || '' };
    const change = { stageId: toStageId, order };
    if (stageChanged) Object.assign(change, outcomeFields(deal, to, lostReason));
    if (!stageChanged && Math.abs(num(deal.order) - order) < 1e-12) return false;

    const renum = [];
    if (prevO != null && nextO != null && Math.abs(nextO - prevO) < 1e-6) {
      const seq = col.slice();
      seq.splice(insertIdx, 0, deal);
      seq.forEach((d, i) => {
        const o = i + 1;
        if (d.id === dealId) order = o;
        else if (num(d.order) !== o) renum.push({ id: d.id, from: d.order, to: o });
      });
      change.order = order;
    }
    await writeMany(async () => {
      const ps = [patchRaw('deals', dealId, change)];
      renum.forEach((r) => ps.push(patchRaw('deals', r.id, { order: r.to })));
      await Promise.all(ps);
    });
    S.flashId = dealId;
    if (!opts.noUndo) {
      const msg = stageChanged ? '« ' + (deal.title || 'Affaire') + ' » → ' + (to.name || 'étape') : 'Affaire déplacée';
      pushUndo(msg, async () => {
        await writeMany(async () => {
          const ps = [patchRaw('deals', dealId, before)];
          renum.forEach((r) => ps.push(patchRaw('deals', r.id, { order: r.from })));
          await Promise.all(ps);
        });
        S.flashId = dealId;
      });
    }
    return true;
  }

  async function createDeal(fields, open) {
    if (!canEdit()) return null;
    const db = DB();
    let stageId = fields && fields.stageId;
    if (!stageId) { const s = openStages(db)[0] || db.stages[0]; stageId = s && s.id; }
    if (!stageId) { toast("Créez d'abord le pipeline."); return null; }
    const col = dealsInStage(stageId, db, true);
    const atTop = fields && fields.atTop;
    const order = atTop ? (col.length ? num(col[0].order) - 1 : 1) : (col.length ? num(col[col.length - 1].order) + 1 : 1);
    const f = Object.assign({}, fields || {});
    delete f.atTop;
    const deal = newDeal(Object.assign(f, { stageId, order }));
    const st = db.stageById.get(stageId);
    Object.assign(deal, outcomeFields(deal, st));
    await put('deals', deal);
    S.flashId = deal.id;
    if (open) openDeal(deal.id, { selectTitle: true });
    return deal;
  }

  async function deleteDeal(dealId) {
    const db = DB();
    const deal = db.dealById.get(dealId);
    if (!deal) return;
    const acts = (db.actsByDeal.get(dealId) || []).map(clone);
    const ok = await confirmDialog({
      title: "Supprimer l'affaire ?",
      text: '« ' + (deal.title || 'Sans titre') + ' » sera supprimée' + (acts.length ? ', avec ' + plural(acts.length, 'activité liée', 'activités liées') : '') + '. Vous pourrez annuler juste après.',
      confirm: 'Supprimer', danger: true
    });
    if (!ok) return;
    const snap = clone(deal);
    if (S.openDealId === dealId) closeDealModal();
    await writeMany(async () => {
      await Promise.all([removeRaw('deals', dealId)].concat(acts.map((a) => removeRaw('activities', a.id))));
    });
    pushUndo('Affaire supprimée', async () => {
      await writeMany(async () => { await Promise.all([putRaw('deals', snap)].concat(acts.map((a) => putRaw('activities', a)))); });
    });
  }

  async function setArchived(dealId, archived) {
    const deal = DB().dealById.get(dealId);
    if (!deal) return;
    await patch('deals', dealId, { archived: !!archived });
    pushUndo(archived ? 'Affaire archivée' : 'Affaire désarchivée', () => patch('deals', dealId, { archived: !archived }));
  }

  async function duplicateDeal(dealId) {
    const db = DB();
    const d = db.dealById.get(dealId);
    if (!d || !canEdit()) return;
    const col = dealsInStage(d.stageId, db, true);
    const idx = col.findIndex((x) => x.id === d.id);
    const next = col[idx + 1];
    const copy = clone(d);
    delete copy.createdAt; delete copy.updatedAt; delete copy.sample;
    copy.id = uid();
    copy.title = (d.title || 'Affaire') + ' (copie)';
    copy.order = midOrder(num(d.order), next ? num(next.order) : null);
    copy.checklist = (d.checklist || []).map((it) => ({ id: uid(), text: it.text, done: !!it.done }));
    copy.archived = false;
    await put('deals', copy);
    toast('Affaire dupliquée');
    openDeal(copy.id, { selectTitle: true });
  }

  async function addActivity(fields) {
    if (!canEdit()) return null;
    const a = Object.assign({ id: uid(), type: 'note', text: '', dealId: null, companyId: null, contactId: null, dueDate: '', done: false, authorId: S.prefs.meId && DB().memberById.has(S.prefs.meId) ? S.prefs.meId : null }, fields);
    if (a.type !== 'tache') { a.dueDate = ''; a.done = false; }
    await put('activities', a);
    return a;
  }
  async function deleteActivity(id) {
    const a = DB().activities.find((x) => x.id === id);
    if (!a) return;
    const snap = clone(a);
    await remove('activities', id);
    pushUndo('Activité supprimée', () => put('activities', snap));
  }
  async function toggleTask(id, done) {
    const a = DB().activities.find((x) => x.id === id);
    if (!a) return;
    await patch('activities', id, { done: !!done });
    if (done) pushUndo('Tâche terminée', () => patch('activities', id, { done: false }));
  }

  /* =====================================================================
   * 6. RENDU : ORDONNANCEMENT, PRÉSERVATION DU FOCUS, AUTOSIZE
   * ===================================================================== */

  const dirty = { colls: new Set(), dealIds: new Set(), all: false };
  let rafId = 0;

  function invalidate(coll, ids) {
    if (!coll) dirty.all = true;
    else {
      dirty.colls.add(coll);
      if (coll === 'deals' && Array.isArray(ids)) ids.forEach((id) => dirty.dealIds.add(id));
      else if (coll === 'deals') dirty.all = true;
    }
    schedule();
  }
  function schedule() {
    if (rafId) return;
    rafId = requestAnimationFrame(flush);
  }
  function flush() {
    rafId = 0;
    if (S.drag) { S.renderPending = true; return; }
    const d = { colls: new Set(dirty.colls), dealIds: new Set(dirty.dealIds), all: dirty.all };
    dirty.colls.clear(); dirty.dealIds.clear(); dirty.all = false;
    try {
      renderView(S.view, d);
      updateLayers(d);
      if (popover && !popover.anchor.isConnected) {
        const sid = popover.data.stageId;
        const na = sid && $('.column[data-stage-id="' + cssEsc(sid) + '"] .column-menu-btn');
        if (na) { popover.anchor = na; positionPopover(); } else closePopover();
      }
    } catch (e) {
      if (window.console) console.error('[Kirving CRM] rendu', e);
    }
  }
  function renderAllSoon() { dirty.all = true; schedule(); }

  /** Clé de focus d'un élément (pour le retrouver après re-rendu). */
  function focusKey(el) {
    if (!el || el === document.body) return null;
    return el.getAttribute('data-fk') || null;
  }
  /** Exécute fn (qui remplace du HTML dans root) en conservant focus, sélection, valeur en cours et défilements. */
  function withFocus(root, fn) {
    const a = document.activeElement;
    let key = null, val = null, ss = null, se = null;
    if (a && root.contains(a)) {
      key = focusKey(a);
      if (key && ('value' in a) && a.type !== 'checkbox' && a.type !== 'radio' && a.tagName !== 'BUTTON' && a.tagName !== 'SELECT') {
        val = a.value;
        try { ss = a.selectionStart; se = a.selectionEnd; } catch (e) { /* ignore */ }
      }
    }
    const scrolls = [];
    $$('[data-sk]', root).forEach((el) => { if (el.scrollTop || el.scrollLeft) scrolls.push([el.getAttribute('data-sk'), el.scrollTop, el.scrollLeft]); });
    fn();
    scrolls.forEach(([k, t, l]) => { const el = root.querySelector('[data-sk="' + cssEsc(k) + '"]'); if (el) { el.scrollTop = t; el.scrollLeft = l; } });
    autosizeAll(root);
    if (key) {
      const el = root.querySelector('[data-fk="' + cssEsc(key) + '"]');
      if (el) {
        if (val !== null && 'value' in el) el.value = val;
        try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }
        if (ss !== null) { try { el.setSelectionRange(ss, se); } catch (e) { /* ignore */ } }
        if (el.classList.contains('autosize')) autosize(el);
      }
    }
  }
  function autosize(el) {
    if (!el || el.tagName !== 'TEXTAREA') return;
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
  }
  function autosizeAll(root) { $$('textarea.autosize', root).forEach(autosize); }

  function setHTML(root, html) { withFocus(root, () => { root.innerHTML = html; }); }

  /** Met à jour les champs [data-edit] d'un conteneur un par un, sans toucher au champ focalisé. */
  function syncFields(root, getVal) {
    $$('[data-edit]', root).forEach((el) => {
      if (el === document.activeElement) return;
      const field = el.getAttribute('data-edit').split(':')[1];
      const v = getVal(field, el);
      if (v === undefined) return;
      if (el.type === 'checkbox') { if (el.checked !== !!v) el.checked = !!v; }
      else {
        const s = v == null ? '' : String(v);
        if (el.value !== s) { el.value = s; if (el.classList.contains('autosize')) autosize(el); }
      }
      el.disabled = !canEdit();
    });
  }

  /* =====================================================================
   * 7. ROUTEUR
   * ===================================================================== */

  function viewFromHash() {
    const h = (location.hash || '').replace(/^#/, '');
    return VIEWS.includes(h) ? h : null;
  }
  function setView(v, opts) {
    if (!VIEWS.includes(v)) v = 'pipeline';
    S.view = v;
    S.prefs.lastView = v;
    savePrefs();
    const app = $('#app');
    if (app) app.setAttribute('data-view', v);
    $$('#main > section.view').forEach((sec) => { sec.hidden = sec.getAttribute('data-view') !== v; });
    $$('.nav-link').forEach((a) => {
      if (a.getAttribute('data-view') === v) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    closePopover();
    renderView(v, { all: true, colls: new Set(), dealIds: new Set() });
    const main = $('#main');
    if (main && !(opts && opts.noScroll)) main.scrollTop = 0;
  }
  function onHashChange() {
    const v = viewFromHash();
    if (v) setView(v);
  }
  function go(v) {
    if (location.hash !== '#' + v) location.hash = v;
    else setView(v);
  }

  function section(v) { return document.getElementById('view-' + v); }

  function renderView(v, d) {
    switch (v) {
      case 'pipeline': renderPipeline(d); break;
      case 'entreprises': renderCompanies(); break;
      case 'contacts': renderContacts(); break;
      case 'activites': renderActivities(); break;
      case 'tableau-de-bord': renderDashboard(); break;
      case 'reglages': renderSettings(); break;
      default: break;
    }
  }

  /* =====================================================================
   * 8. SYNCHRO, BANNIÈRES, TOASTS
   * ===================================================================== */

  function syncState(st) {
    if (!st.mode) return st.error ? 'error' : (st.stale ? 'stale' : 'loading');
    if (st.error) return 'error';
    if (st.readOnly) return 'readonly';
    if (st.stale) return 'stale';
    if (st.mode === 'db') return st.ready ? 'db' : 'loading';
    return 'local';
  }
  function updateSync() {
    const el = $('#sync');
    if (!el) return;
    const st = status();
    const state = syncState(st);
    el.setAttribute('data-state', state);
    const lab = $('.sync-label', el);
    if (lab) lab.textContent = SYNC_LABELS[state];
    el.setAttribute('title', state === 'error' ? ('Erreur : ' + (st.error || 'inconnue')) : SYNC_LABELS[state]);
    const nb = $('#newDealBtn');
    if (nb) { nb.disabled = !canEdit(); nb.hidden = !!st.readOnly; }
  }

  const dismissed = new Set();
  function renderBanners() {
    const host = $('#banners');
    if (!host) return;
    const st = status();
    const list = [];
    if (st.error) list.push({ id: 'error', tone: 'error', icon: 'x-circle', text: 'Erreur de synchronisation : ' + st.error + '. Les modifications peuvent ne pas être enregistrées.', action: 'reload', label: 'Recharger' });
    if (st.readOnly) list.push({ id: 'ro', tone: 'warn', icon: 'archive', text: 'Lecture seule : vous pouvez consulter le CRM mais pas le modifier.' });
    if (st.stale) list.push({ id: 'stale', tone: 'warn', icon: 'clock', text: 'Connexion lente : les données affichées peuvent ne pas être à jour.' });
    if (st.fallback) list.push({ id: 'local', tone: 'info', icon: 'settings', text: 'Données enregistrées dans ce navigateur uniquement.', dismiss: true });
    if (st.persistent === false) list.push({ id: 'mem', tone: 'warn', icon: 'settings', text: 'Stockage du navigateur indisponible : les données seront perdues à la fermeture. Exportez-les depuis les réglages.' });
    const html = list.filter((b) => !dismissed.has(b.id)).map((b) =>
      '<div class="banner" data-tone="' + b.tone + '" data-banner="' + b.id + '">' + icon(b.icon) + '<span>' + esc(b.text) + '</span>' +
      (b.action ? '<button class="link-btn" type="button" data-action="' + b.action + '">' + esc(b.label) + '</button>' : '') +
      (b.dismiss ? '<button class="link-btn" type="button" data-action="dismiss-banner" data-id="' + b.id + '">Masquer</button>' : '') +
      '</div>').join('');
    if (host.innerHTML !== html) host.innerHTML = html;
  }

  const recentToasts = new Map();
  function toast(msg, opts) {
    opts = opts || {};
    const host = $('#toasts');
    if (!host) return null;
    if (!opts.action) {
      const last = recentToasts.get(msg);
      if (last && Date.now() - last < 2000) return null;
      recentToasts.set(msg, Date.now());
      if (recentToasts.size > 20) recentToasts.clear();
    }
    const el = document.createElement('div');
    el.className = 'toast' + (opts.error ? ' is-error' : '');
    el.setAttribute('role', opts.error ? 'alert' : 'status');
    const span = document.createElement('span');
    span.className = 'toast-msg';
    span.textContent = msg;
    el.appendChild(span);
    if (opts.action) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'toast-action';
      b.textContent = opts.actionLabel || 'Annuler';
      b.addEventListener('click', () => { dismiss(); opts.action(); }, { once: true });
      el.appendChild(b);
    }
    host.appendChild(el);
    while (host.children.length > 3) host.removeChild(host.firstElementChild);
    let timer = setTimeout(dismiss, opts.ms || (opts.error ? 8000 : 6000));
    function dismiss() { clearTimeout(timer); timer = 0; if (el.parentNode) el.parentNode.removeChild(el); }
    el.addEventListener('pointerenter', () => { clearTimeout(timer); });
    el.addEventListener('pointerleave', () => { if (el.parentNode) timer = setTimeout(dismiss, 2500); });
    return { el, dismiss };
  }

  /* =====================================================================
   * 9. ANNULER (pile de 20)
   * ===================================================================== */

  const undoStack = [];
  function pushUndo(label, fn) {
    const entry = { label, fn, toast: null };
    undoStack.push(entry);
    while (undoStack.length > 20) undoStack.shift();
    entry.toast = toast(label, { action: () => runUndo(entry), actionLabel: 'Annuler' });
  }
  async function runUndo(entry) {
    const i = undoStack.indexOf(entry);
    if (i < 0) return;
    undoStack.splice(i, 1);
    if (entry.toast) entry.toast.dismiss();
    if (!canEdit()) return;
    try { await entry.fn(); toast('Annulé : ' + entry.label.charAt(0).toLowerCase() + entry.label.slice(1), { ms: 2500 }); }
    catch (e) { onWriteError(e); }
  }
  function undoLast() {
    const e = undoStack[undoStack.length - 1];
    if (e) runUndo(e);
    else toast('Rien à annuler', { ms: 2000 });
  }

  /* =====================================================================
   * 10. CALQUES : DIALOGUES, TIROIRS, PALETTE, POPOVERS
   * ===================================================================== */

  const layers = []; // {el, backdrop, kind, returnFocus, onClose, data}
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  function openLayer(kind, cls, html, opts) {
    opts = opts || {};
    closePopover();
    const layer = $('#layer');
    const backdrop = document.createElement('div');
    backdrop.className = 'backdrop';
    backdrop.setAttribute('data-close', '');
    const el = document.createElement('div');
    el.className = 'modal ' + cls;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    if (opts.labelledby) el.setAttribute('aria-labelledby', opts.labelledby);
    if (opts.label) el.setAttribute('aria-label', opts.label);
    el.innerHTML = html;
    layer.appendChild(backdrop);
    layer.appendChild(el);
    const entry = { el, backdrop, kind, returnFocus: opts.returnFocus || document.activeElement, onClose: opts.onClose, data: opts.data || {} };
    layers.push(entry);
    document.body.classList.add('has-modal');
    autosizeAll(el);
    const f = opts.focus ? $(opts.focus, el) : $(FOCUSABLE.split(', ').map((s) => s).join(', '), el);
    const target = f || el;
    if (target === el) el.setAttribute('tabindex', '-1');
    requestAnimationFrame(() => { try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); } });
    return entry;
  }
  function topLayer() { return layers[layers.length - 1] || null; }
  function closeLayer(entry, reason) {
    if (!entry) entry = topLayer();
    if (!entry) return;
    const i = layers.indexOf(entry);
    if (i < 0) return;
    layers.splice(i, 1);
    if (entry.onClose) { try { entry.onClose(reason); } catch (e) { /* ignore */ } }
    entry.el.remove();
    entry.backdrop.remove();
    if (!layers.length) document.body.classList.remove('has-modal');
    const rf = entry.returnFocus;
    let target = rf && document.contains(rf) ? rf : null;
    if (!target && entry.kind === 'deal' && entry.data.dealId) target = $('.card[data-deal-id="' + cssEsc(entry.data.dealId) + '"]');
    if (!target && layers.length) target = topLayer().el;
    if (target) { try { target.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
  }
  function layerOf(el) { return layers.find((l) => l.el === el || l.backdrop === el || l.el.contains(el)) || null; }
  function trapFocus(ev) {
    const top = topLayer();
    if (!top) return;
    const items = $$(FOCUSABLE, top.el).filter((x) => x.offsetParent !== null || x === document.activeElement);
    if (!items.length) { ev.preventDefault(); top.el.focus(); return; }
    const first = items[0], last = items[items.length - 1];
    const a = document.activeElement;
    if (!top.el.contains(a)) { ev.preventDefault(); first.focus(); return; }
    if (ev.shiftKey && a === first) { ev.preventDefault(); last.focus(); }
    else if (!ev.shiftKey && a === last) { ev.preventDefault(); first.focus(); }
  }

  /** Dialogue de confirmation → Promise<boolean>. */
  function confirmDialog(o) {
    return new Promise((resolve) => {
      let done = false;
      const html =
        '<header class="modal-head"><h2 class="modal-title" id="cTitle">' + esc(o.title) + '</h2></header>' +
        '<p class="modal-text">' + esc(o.text || '') + '</p>' +
        '<div class="modal-actions"><button class="btn btn-ghost" type="button" data-close>Annuler</button>' +
        '<button class="btn ' + (o.danger ? 'btn-danger' : 'btn-primary') + '" type="button" data-confirm>' + esc(o.confirm || 'Confirmer') + '</button></div>';
      const entry = openLayer('confirm', 'modal-confirm', html, {
        labelledby: 'cTitle', focus: '[data-confirm]',
        onClose: () => { if (!done) { done = true; resolve(false); } }
      });
      $('[data-confirm]', entry.el).addEventListener('click', () => { done = true; resolve(true); closeLayer(entry, 'ok'); });
    });
  }

  /**
   * Petit formulaire en dialogue → Promise<valeurs|null>.
   * fields : [{name, label, type:'text'|'email'|'tel'|'select'|'textarea'|'date'|'number', options:[[v,l]], value, required, hint}]
   */
  function formDialog(o) {
    return new Promise((resolve) => {
      let done = false;
      const fid = 'fd' + Math.random().toString(36).slice(2, 7);
      const fieldsHtml = o.fields.map((f, i) => {
        const id = fid + '-' + i;
        let ctl;
        if (f.type === 'select') {
          ctl = '<select class="select" id="' + id + '" name="' + esc(f.name) + '">' + f.options.map((op) => '<option value="' + esc(op[0]) + '"' + (String(op[0]) === String(f.value == null ? '' : f.value) ? ' selected' : '') + '>' + esc(op[1]) + '</option>').join('') + '</select>';
        } else if (f.type === 'textarea') {
          ctl = '<textarea class="input autosize" id="' + id + '" name="' + esc(f.name) + '" rows="2">' + esc(f.value || '') + '</textarea>';
        } else if (f.type === 'seg') {
          ctl = '<div class="seg" role="group" aria-label="' + esc(f.label) + '">' + f.options.map((op) => '<button type="button" class="seg-btn" data-seg="' + esc(f.name) + '" data-value="' + esc(op[0]) + '" aria-pressed="' + (op[0] === f.value) + '">' + esc(op[1]) + '</button>').join('') + '</div><input type="hidden" name="' + esc(f.name) + '" value="' + esc(f.value || '') + '">';
        } else {
          ctl = '<input class="input" id="' + id + '" name="' + esc(f.name) + '" type="' + (f.type || 'text') + '" value="' + esc(f.value == null ? '' : f.value) + '"' + (f.required ? ' required' : '') + (f.placeholder ? ' placeholder="' + esc(f.placeholder) + '"' : '') + ' autocomplete="off">';
        }
        const lab = f.type === 'seg' ? '<span class="field-label">' + esc(f.label) + '</span>' : '<label class="field-label" for="' + id + '">' + esc(f.label) + '</label>';
        return '<div class="field">' + lab + ctl + (f.hint ? '<span class="field-hint">' + esc(f.hint) + '</span>' : '') + '</div>';
      }).join('');
      const html =
        '<form novalidate>' +
        '<header class="modal-head"><h2 class="modal-title" id="' + fid + 't">' + esc(o.title) + '</h2></header>' +
        (o.text ? '<p class="modal-text">' + esc(o.text) + '</p>' : '') +
        fieldsHtml +
        '<div class="modal-actions"><button class="btn btn-ghost" type="button" data-close>Annuler</button>' +
        '<button class="btn ' + (o.danger ? 'btn-danger' : 'btn-primary') + '" type="submit">' + esc(o.submit || 'Valider') + '</button></div></form>';
      const entry = openLayer('form', 'modal-confirm', html, {
        labelledby: fid + 't', focus: 'input:not([type=hidden]), select, textarea',
        onClose: () => { if (!done) { done = true; resolve(null); } }
      });
      const form = $('form', entry.el);
      form.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-seg]');
        if (!b) return;
        const name = b.getAttribute('data-seg');
        $$('[data-seg="' + cssEsc(name) + '"]', form).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        form.elements[name].value = b.getAttribute('data-value');
      });
      form.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const vals = {};
        for (const f of o.fields) {
          const el = form.elements[f.name];
          vals[f.name] = el ? String(el.value).trim() : '';
          if (f.required && !vals[f.name]) { el.focus(); el.setAttribute('aria-invalid', 'true'); return; }
        }
        done = true;
        resolve(vals);
        closeLayer(entry, 'ok');
      });
    });
  }

  function askLostReason(deal) {
    return formDialog({
      title: 'Raison de la perte',
      text: '« ' + (deal.title || 'Affaire') + ' » passe en perdu. Pourquoi ?',
      fields: [{ name: 'reason', label: 'Raison', type: 'select', value: deal.lostReason && LOST_REASONS.includes(deal.lostReason) ? deal.lostReason : 'Prix', options: LOST_REASONS.map((r) => [r, r]) }],
      submit: 'Marquer perdu', danger: true
    }).then((v) => (v ? (v.reason || 'Autre') : null));
  }

  /* ---------- Popover (menu de colonne, couleurs) ---------- */
  let popover = null; // {el, anchor, render}
  function openPopover(anchor, html, opts) {
    closePopover();
    const el = document.createElement('div');
    el.className = 'popover';
    el.setAttribute('role', 'menu');
    el.innerHTML = html;
    $('#layer').appendChild(el);
    popover = { el, anchor, data: (opts && opts.data) || {} };
    positionPopover();
    const f = $('input, select, .menu-item, .swatch, button', el);
    if (f) f.focus({ preventScroll: true });
    return popover;
  }
  function setPopoverHTML(html) {
    if (!popover) return;
    popover.el.innerHTML = html;
    positionPopover();
    const f = $('input, select, .menu-item, .swatch, button', popover.el);
    if (f) f.focus({ preventScroll: true });
  }
  function positionPopover() {
    if (!popover) return;
    const r = popover.anchor.getBoundingClientRect();
    const el = popover.el;
    el.style.position = 'fixed';
    el.style.top = '0px'; el.style.left = '0px';
    const w = el.offsetWidth, h = el.offsetHeight;
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    let left = r.right - w; if (left < 8) left = Math.min(r.left, vw - w - 8); left = clamp(left, 8, Math.max(8, vw - w - 8));
    let top = r.bottom + 6; if (top + h > vh - 8) top = Math.max(8, r.top - h - 6);
    el.style.top = Math.round(top) + 'px';
    el.style.left = Math.round(left) + 'px';
  }
  function closePopover(refocus) {
    if (!popover) return;
    const p = popover;
    popover = null;
    p.el.remove();
    if (refocus && p.anchor && document.contains(p.anchor)) p.anchor.focus({ preventScroll: true });
  }

  /* =====================================================================
   * 11. VUE PIPELINE
   * ===================================================================== */

  let lastDealStage = new Map(); // dealId → stageId au dernier rendu du tableau

  function filtersActive() {
    const f = S.prefs.filters;
    return !!(f.q || f.owner || f.label || f.offer || f.late || f.mine || f.archived);
  }
  function dealMatches(d, db, f, q) {
    if (f.archived ? !d.archived : d.archived) return false;
    if (f.owner && (f.owner === '__none' ? !!d.ownerId : d.ownerId !== f.owner)) return false;
    if (f.label && !(d.labels || []).includes(f.label)) return false;
    if (f.offer && d.offer !== f.offer) return false;
    if (f.late && !isOverdue(d, db)) return false;
    if (f.mine && (!S.prefs.meId || d.ownerId !== S.prefs.meId)) return false;
    if (q) {
      const c = db.contactById.get(d.contactId);
      const hay = norm((d.title || '') + ' ' + companyName(d.companyId, db) + ' ' + contactName(c));
      if (!hay.includes(q)) return false;
    }
    return true;
  }
  function visibleDealsByStage(db) {
    const f = S.prefs.filters;
    const q = norm(f.q).trim();
    const by = new Map(db.stages.map((s) => [s.id, []]));
    db.deals.forEach((d) => { if (by.has(d.stageId) && dealMatches(d, db, f, q)) by.get(d.stageId).push(d); });
    by.forEach((arr) => arr.sort((a, b) => num(a.order) - num(b.order)));
    return by;
  }
  function pipelineTotals(db) {
    const now = new Date();
    let open = 0, w = 0, wonMonth = 0, nOpen = 0, nLate = 0, nWonMonth = 0;
    db.deals.forEach((d) => {
      const k = kindOf(d, db);
      if (k === 'open' && !d.archived) { open += d.amount; w += weighted(d, db); nOpen++; if (isOverdue(d, db)) nLate++; }
      if (k === 'won' && sameMonth(parseAny(d.wonAt), now)) { wonMonth += d.amount; nWonMonth++; }
    });
    return { open, w, wonMonth, nOpen, nLate, nWonMonth };
  }

  function renderPipeline(d) {
    const sec = section('pipeline');
    if (!sec) return;
    if (!READY()) {
      if (!sec._loading) {
        const tpl = $('#tpl-loading');
        sec.innerHTML = '';
        if (tpl && tpl.content) sec.appendChild(tpl.content.cloneNode(true));
        else sec.innerHTML = '<div class="board is-loading" aria-busy="true">' + [1, 2, 3, 4].map(() => '<section class="column"><div class="skeleton"></div><div class="skeleton"></div></section>').join('') + '</div>';
        sec._loading = true;
      }
      return;
    }
    if (sec._loading) { sec._loading = false; sec.innerHTML = ''; }
    const db = DB();
    if (!db.stages.length) { renderOnboard(sec); return; }
    const board = $('#board', sec);
    const structural = !board || !$('.view-head', sec) || d.all || ['stages', 'labels', 'members', 'companies', 'contacts', 'activities'].some((c) => d.colls.has(c));
    if (structural) {
      if (!board) {
        sec.innerHTML = '<div class="view-head" id="pipeHead"></div><p class="sample-note" id="pipeSample" hidden></p><div class="board" id="board" data-sk="board"></div>';
      }
      renderPipeHead(db);
      renderBoard(db);
      return;
    }
    if (d.colls.has('deals')) {
      renderPipeHead(db);
      const touched = new Set();
      d.dealIds.forEach((id) => {
        const was = lastDealStage.get(id);
        if (was) touched.add(was);
        const deal = db.dealById.get(id);
        if (deal) touched.add(deal.stageId);
      });
      if (!touched.size) { renderBoard(db); return; }
      renderBoard(db, touched);
    }
  }

  function renderOnboard(sec) {
    let ob = $('.onboard', sec);
    if (!ob) {
      sec.innerHTML = '';
      const tpl = $('#tpl-onboard');
      const frag = tpl && tpl.content ? tpl.content.cloneNode(true) : null;
      if (frag && frag.querySelector('.onboard')) sec.appendChild(frag);
      else {
        const div = document.createElement('div');
        div.className = 'onboard';
        if (frag) div.appendChild(frag);
        else div.innerHTML = '<h1 class="empty-title">Bienvenue dans Kirving CRM</h1><p class="empty-text">Créez votre pipeline commercial pour commencer.</p><div class="empty-actions"><button class="btn btn-primary" type="button" data-action="create-pipeline">Créer le pipeline Kirving</button><button class="btn btn-ghost" type="button" data-action="load-sample">Charger des données d\'exemple</button></div>';
        sec.appendChild(div);
      }
      ob = $('.onboard', sec);
    }
    $$('[data-action="create-pipeline"], [data-action="load-sample"]', sec).forEach((b) => {
      b.disabled = !canEdit();
      if (RO()) b.title = 'Lecture seule'; else b.removeAttribute('title');
      if (!b.getAttribute('type')) b.setAttribute('type', 'button');
    });
  }

  function optionList(pairs, selected) {
    return pairs.map((p) => '<option value="' + esc(p[0]) + '"' + (String(p[0]) === String(selected == null ? '' : selected) ? ' selected' : '') + '>' + esc(p[1]) + '</option>').join('');
  }

  function renderPipeHead(db) {
    const head = $('#pipeHead');
    if (!head) return;
    const f = S.prefs.filters;
    const t = pipelineTotals(db);
    const meOk = S.prefs.meId && db.memberById.has(S.prefs.meId);
    if (f.mine && !meOk) f.mine = false;
    const subParts = [plural(t.nOpen, 'affaire en cours', 'affaires en cours')];
    if (t.nLate) subParts.push(plural(t.nLate, 'en retard', 'en retard'));
    if (filtersActive()) {
      const vis = Array.from(visibleDealsByStage(db).values()).reduce((n, a) => n + a.length, 0);
      subParts.push(plural(vis, 'affaire affichée', 'affaires affichées') + (f.archived ? ' (archivées)' : ''));
    }
    const kpi = (label, v) => '<div class="kpi"><span class="kpi-label">' + esc(label) + '</span><strong class="kpi-value money">' + esc(money(v)) + '</strong></div>';
    const chip = (id, key, label) => '<button class="chip" type="button" id="' + id + '" data-chip="' + key + '" aria-pressed="' + !!f[key] + '">' + esc(label) + '</button>';
    const html =
      '<div class="view-titles"><h1 class="view-title">Pipeline</h1><p class="view-sub">' + esc(subParts.join(' · ')) + '</p></div>' +
      '<div class="view-kpis">' + kpi('Pipeline ouvert', t.open) + kpi('Pondéré', t.w) + kpi('Gagné ce mois', t.wonMonth) + '</div>' +
      '<div class="toolbar">' +
      '<label class="search-field">' + icon('search') + '<input class="input" type="search" id="pipeSearch" data-fk="pipeSearch" placeholder="Filtrer les affaires" aria-label="Filtrer les affaires" value="' + esc(f.q) + '" autocomplete="off"></label>' +
      '<select class="select" id="fOwner" data-filter="owner" aria-label="Responsable">' + optionList([['', 'Tous les responsables']].concat(db.members.map((m) => [m.id, m.name || 'Sans nom'])).concat([['__none', 'Sans responsable']]), f.owner) + '</select>' +
      '<select class="select" id="fLabel" data-filter="label" aria-label="Étiquette">' + optionList([['', 'Toutes les étiquettes']].concat(db.labels.map((l) => [l.id, l.name || 'Sans nom'])), f.label) + '</select>' +
      '<select class="select" id="fOffer" data-filter="offer" aria-label="Offre">' + optionList([['', 'Toutes les offres']].concat(OFFERS.map((o) => [o, o])), f.offer) + '</select>' +
      chip('fLate', 'late', 'En retard') +
      (meOk ? chip('fMine', 'mine', 'Mes affaires') : '') +
      chip('fArchived', 'archived', 'Archivées') +
      (filtersActive() ? '<button class="link-btn" type="button" data-action="reset-filters">Réinitialiser</button>' : '') +
      '</div>';
    setHTML(head, html);
    const note = $('#pipeSample');
    if (note) {
      note.hidden = !db.hasSample;
      const nh = 'Données d\'exemple — <button class="link-btn" type="button" data-action="clear-sample"' + (canEdit() ? '' : ' disabled') + '>Supprimer</button>';
      if (note.innerHTML !== nh) note.innerHTML = nh;
    }
  }

  function cardHTML(d, db) {
    const comp = db.companyById.get(d.companyId);
    const owner = db.memberById.get(d.ownerId);
    const labels = (d.labels || []).map((id) => db.labelById.get(id)).filter(Boolean);
    const acts = (db.actsByDeal.get(d.id) || []).length;
    const ck = d.checklist || [];
    const ckDone = ck.filter((x) => x.done).length;
    const st = stageOf(d, db);
    let dateCls = '';
    if (isOverdue(d, db)) dateCls = ' is-overdue'; else if (isSoon(d, db)) dateCls = ' is-soon';
    const aria = [d.title || 'Sans titre', comp && comp.name, money(d.amount), d.closeDate && ('clôture ' + fmtDate(d.closeDate)), st && st.name].filter(Boolean).join(' — ');
    let h = '<article class="card' + (d.archived ? ' is-archived' : '') + (S.flashId === d.id ? ' is-flash' : '') + '" tabindex="0" data-deal-id="' + esc(d.id) + '" data-fk="card-' + esc(d.id) + '" data-prio="' + esc(d.priority || 'normal') + '" aria-label="' + esc(aria) + '">';
    if (labels.length) h += '<div class="card-labels">' + labels.map((l) => '<span class="label" style="--label:' + esc(safeColor(l.color)) + '">' + esc(l.name) + '</span>').join('') + '</div>';
    h += '<h3 class="card-title">' + esc(d.title || 'Sans titre') + '</h3>';
    if (comp) h += '<div class="card-company">' + icon('building') + esc(comp.name || 'Sans nom') + '</div>';
    h += '<div class="card-meta">';
    h += '<span class="card-amount money">' + esc(money(d.amount)) + '</span>';
    if (d.closeDate) h += '<span class="card-date' + dateCls + '" title="Clôture prévue le ' + esc(fmtDate(d.closeDate)) + '">' + icon('calendar') + esc(fmtDateShort(d.closeDate)) + '</span>';
    if (ck.length) h += '<span class="card-check' + (ckDone === ck.length ? ' is-done' : '') + '" title="Checklist">' + icon('checklist') + ckDone + '/' + ck.length + '</span>';
    if (acts) h += '<span class="card-notes" title="' + esc(plural(acts, 'activité', 'activités')) + '">' + icon('comment') + acts + '</span>';
    if (d.priority === 'high') h += '<span class="card-flag" title="Priorité haute">' + icon('flag') + '</span>';
    if (owner) h += avatar(owner, 'sm');
    h += '</div></article>';
    return h;
  }

  function columnHTML(s, deals, db) {
    const kind = s.kind || 'open';
    const total = deals.reduce((n, d) => n + d.amount, 0);
    const w = deals.reduce((n, d) => n + weighted(d, db), 0);
    const wip = s.wipLimit != null && s.wipLimit !== '' && num(s.wipLimit, 0) > 0 ? num(s.wipLimit) : null;
    const activeCount = dealsInStage(s.id, db).length;
    const edit = canEdit();
    let h = '<section class="column" data-stage-id="' + esc(s.id) + '" data-kind="' + esc(kind) + '" style="--stage:' + stageVar(s) + '" aria-label="' + esc((s.name || 'Étape') + ', ' + plural(deals.length, 'affaire', 'affaires')) + '">';
    h += '<header class="column-head"><span class="column-dot"></span><h2 class="column-title">' + esc(s.name || 'Sans nom') + '</h2><span class="column-count">' + deals.length + '</span>';
    if (edit) h += '<button class="icon-btn column-menu-btn" type="button" data-action="column-menu" data-id="' + esc(s.id) + '" aria-label="Options de la colonne ' + esc(s.name || '') + '" aria-haspopup="menu">' + icon('more') + '</button>';
    h += '<div class="column-sum"><strong class="money">' + esc(money(total)) + '</strong><span class="muted">pondéré ' + esc(money(w)) + '</span></div>';
    if (wip) h += '<div class="column-wip' + (activeCount > wip ? ' is-over' : '') + '" title="Limite de travail en cours">' + activeCount + ' / ' + wip + '</div>';
    h += '</header><div class="column-body" data-sk="col-' + esc(s.id) + '">';
    h += deals.map((d) => cardHTML(d, db)).join('');
    if (!deals.length) h += '<div class="column-empty">' + (filtersActive() ? 'Aucune affaire ne correspond' : 'Déposez une affaire ici') + '</div>';
    h += '</div>';
    if (edit && !S.prefs.filters.archived) {
      h += '<footer class="column-foot">';
      if (S.drafts.quickAddOpen === s.id) {
        h += '<form class="quick-add" data-form="quick-add" data-stage-id="' + esc(s.id) + '"><textarea class="input autosize" rows="2" data-fk="qa-' + esc(s.id) + '" data-draft="quickAdd" placeholder="Titre de l\'affaire" aria-label="Titre de l\'affaire">' + esc(S.drafts.quickAdd[s.id] || '') + '</textarea>' +
          '<div class="quick-add-actions"><button class="btn btn-primary btn-sm" type="submit">Ajouter</button><button class="icon-btn" type="button" data-action="quick-add-close" aria-label="Annuler">' + icon('close') + '</button></div></form>';
      } else {
        h += '<button class="add-card" type="button" data-action="quick-add-open" data-id="' + esc(s.id) + '">' + icon('plus') + 'Ajouter une affaire</button>';
      }
      h += '</footer>';
    }
    h += '</section>';
    return h;
  }

  function addColumnHTML() {
    if (!canEdit() || S.prefs.filters.archived) return '';
    if (S.drafts.addColumnOpen) {
      return '<div class="add-column"><form class="quick-add" data-form="add-column"><input class="input" data-fk="add-col" data-draft="addColumn" placeholder="Nom de la colonne" aria-label="Nom de la colonne" value="' + esc(S.drafts.addColumn || '') + '" autocomplete="off">' +
        '<div class="quick-add-actions"><button class="btn btn-primary btn-sm" type="submit">Ajouter</button><button class="icon-btn" type="button" data-action="add-column-close" aria-label="Annuler">' + icon('close') + '</button></div></form></div>';
    }
    return '<div class="add-column"><button class="add-column-btn" type="button" data-action="add-column-open">+ Ajouter une colonne</button></div>';
  }

  function renderBoard(db, onlyStages) {
    const board = $('#board');
    if (!board) return;
    const by = visibleDealsByStage(db);
    const sl = board.scrollLeft;
    let partialOk = !!onlyStages;
    if (partialOk) {
      onlyStages.forEach((sid) => { if (!db.stageById.has(sid) || !board.querySelector('.column[data-stage-id="' + cssEsc(sid) + '"]')) partialOk = false; });
    }
    if (partialOk) {
      withFocus(board, () => {
        onlyStages.forEach((sid) => {
          const old = board.querySelector('.column[data-stage-id="' + cssEsc(sid) + '"]');
          const tmp = document.createElement('div');
          tmp.innerHTML = columnHTML(db.stageById.get(sid), by.get(sid) || [], db);
          old.replaceWith(tmp.firstElementChild);
        });
      });
    } else {
      withFocus(board, () => {
        board.innerHTML = db.stages.map((s) => columnHTML(s, by.get(s.id) || [], db)).join('') + addColumnHTML();
      });
    }
    board.scrollLeft = sl;
    lastDealStage = new Map();
    db.deals.forEach((d) => lastDealStage.set(d.id, d.stageId));
    afterBoardRender();
  }

  function afterBoardRender() {
    if (S.flashId) {
      const id = S.flashId;
      S.flashId = null;
      setTimeout(() => { const c = $('.card.is-flash[data-deal-id="' + cssEsc(id) + '"]'); if (c) c.classList.remove('is-flash'); }, 900);
    }
    if (S.focusDealAfterRender) {
      const c = $('.card[data-deal-id="' + cssEsc(S.focusDealAfterRender) + '"]');
      S.focusDealAfterRender = null;
      if (c) { c.focus({ preventScroll: false }); c.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    }
  }

  /* ---------- Actions de pipeline ---------- */

  async function createPipeline() {
    if (!canEdit()) return;
    if (DB().stages.length) { toast('Le pipeline existe déjà.'); return; }
    let def;
    try { def = window.Sample && typeof Sample.defaults === 'function' ? Sample.defaults() : null; } catch (e) { def = null; }
    if (!def || !Array.isArray(def.stages) || !def.stages.length) def = builtinDefaults();
    const members = (def.members && def.members.length ? def.members : [{ name: 'Moi', initials: 'MO', color: '#3172E1' }]).map((m) => Object.assign({ id: uid() }, m, { id: m.id || uid() }));
    const stages = def.stages.map((s, i) => Object.assign({ wipLimit: null, kind: 'open', probability: 0, color: 'slate' }, s, { id: s.id || uid(), order: s.order != null ? s.order : i + 1 }));
    const labels = (def.labels || []).map((l) => Object.assign({}, l, { id: l.id || uid() }));
    if ((!S.prefs.meId || !DB().memberById.has(S.prefs.meId)) && members[0]) { S.prefs.meId = members[0].id; savePrefs(); }
    await writeMany(async () => {
      const ps = [];
      stages.forEach((s) => ps.push(putRaw('stages', s)));
      labels.forEach((l) => ps.push(putRaw('labels', l)));
      members.forEach((m) => ps.push(putRaw('members', m)));
      await Promise.all(ps);
    });
    toast('Pipeline Kirving créé. Renommez « ' + (members[0] && members[0].name || 'Moi') + ' » dans les réglages.');
  }

  async function loadSample() {
    if (!canEdit()) return;
    if (!window.Sample || typeof Sample.dataset !== 'function') { toast("Les données d'exemple ne sont pas disponibles.", { error: true }); return; }
    let ds;
    try { ds = Sample.dataset(new Date()); } catch (e) { toast("Impossible de générer les données d'exemple.", { error: true }); return; }
    if (!ds) return;
    const hasStages = DB().stages.length > 0;
    const ms = ds.members || [];
    if ((!S.prefs.meId || !DB().memberById.has(S.prefs.meId)) && ms[0] && ms[0].id) { S.prefs.meId = ms[0].id; savePrefs(); }
    await writeMany(async () => {
      const ps = [];
      COLLS.forEach((c) => {
        if (c === 'stages' && hasStages) return;
        (ds[c] || []).forEach((doc) => ps.push(putRaw(c, Object.assign({ sample: true }, doc, { id: doc.id || uid() }))));
      });
      await Promise.all(ps);
    });
    toast("Données d'exemple chargées.");
  }

  async function clearSample() {
    const db = DB();
    const n = COLLS.reduce((k, c) => k + db[c].filter((x) => x.sample).length, 0);
    if (!n) return;
    const ok = await confirmDialog({ title: "Supprimer les données d'exemple ?", text: plural(n, 'élément marqué « exemple » sera supprimé', 'éléments marqués « exemple » seront supprimés') + ' (étapes, affaires, entreprises, contacts, activités…). Vos propres données sont conservées.', confirm: 'Supprimer', danger: true });
    if (!ok) return;
    if (S.openDealId && db.dealById.get(S.openDealId) && db.dealById.get(S.openDealId).sample) closeDealModal();
    await writeMany(async () => {
      if (typeof Store.clearSample === 'function') { await Store.clearSample(); return; }
      const ps = [];
      COLLS.forEach((c) => db[c].forEach((x) => { if (x.sample) ps.push(removeRaw(c, x.id)); }));
      await Promise.all(ps);
    });
    touch();
    // Nettoyage des références orphelines dans les données réelles restantes
    const after = DB();
    await writeMany(async () => {
      const ps = [];
      after.deals.forEach((d) => {
        const p = {};
        if (d.companyId && !after.companyById.has(d.companyId)) p.companyId = null;
        if (d.contactId && !after.contactById.has(d.contactId)) p.contactId = null;
        if (d.ownerId && !after.memberById.has(d.ownerId)) p.ownerId = null;
        const lb = (d.labels || []).filter((id) => after.labelById.has(id));
        if (lb.length !== (d.labels || []).length) p.labels = lb;
        if (Object.keys(p).length) ps.push(patchRaw('deals', d.id, p));
      });
      await Promise.all(ps);
    });
    toast("Données d'exemple supprimées.");
  }

  async function quickAdd(stageId, text) {
    const title = String(text || '').trim();
    if (!title) return;
    S.drafts.quickAdd[stageId] = '';
    await createDeal({ stageId, title });
  }

  async function addColumn(name) {
    name = String(name || '').trim();
    if (!name || !canEdit()) return;
    const db = DB();
    const last = db.stages[db.stages.length - 1];
    // Insérer avant la première colonne gagné/perdu si elle est en fin de tableau
    const firstClosedIdx = db.stages.findIndex((s) => s.kind === 'won' || s.kind === 'lost');
    let order;
    if (firstClosedIdx > 0 && db.stages.slice(firstClosedIdx).every((s) => s.kind !== 'open')) {
      order = midOrder(num(db.stages[firstClosedIdx - 1].order), num(db.stages[firstClosedIdx].order));
    } else if (firstClosedIdx === 0) order = num(db.stages[0].order) - 1;
    else order = last ? num(last.order) + 1 : 1;
    S.drafts.addColumn = '';
    await put('stages', { id: uid(), name, order, color: 'slate', kind: 'open', probability: 20, wipLimit: null });
    await renumberStagesIfNeeded();
  }

  async function renumberStagesIfNeeded() {
    const st = DB().stages;
    let need = false;
    for (let i = 1; i < st.length; i++) if (Math.abs(num(st[i].order) - num(st[i - 1].order)) < 1e-6) need = true;
    if (!need) return;
    await writeMany(async () => { await Promise.all(st.map((s, i) => patchRaw('stages', s.id, { order: i + 1 }))); });
  }

  async function updateStage(id, partial) {
    const db = DB();
    const s = db.stageById.get(id);
    if (!s || !canEdit()) return;
    await patch('stages', id, partial);
    if (partial.kind && partial.kind !== (s.kind || 'open')) {
      const st = Object.assign({}, s, partial);
      const deals = db.deals.filter((d) => d.stageId === id);
      await writeMany(async () => {
        await Promise.all(deals.map((d) => {
          const f = partial.kind === 'won' ? { wonAt: d.wonAt || isoNow(), lostAt: null, lostReason: '' }
            : partial.kind === 'lost' ? { lostAt: d.lostAt || isoNow(), wonAt: null }
              : outcomeFields(d, st);
          return patchRaw('deals', d.id, f);
        }));
      });
    }
  }

  async function moveStage(id, dir) {
    const st = DB().stages;
    const i = st.findIndex((s) => s.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= st.length) return;
    const seq = st.slice();
    const [x] = seq.splice(i, 1);
    seq.splice(j, 0, x);
    await writeMany(async () => {
      await Promise.all(seq.map((s, k) => (num(s.order) !== k + 1 ? patchRaw('stages', s.id, { order: k + 1 }) : null)).filter(Boolean));
    });
  }

  async function deleteStage(id) {
    const db = DB();
    const s = db.stageById.get(id);
    if (!s || !canEdit()) return;
    const deals = db.deals.filter((d) => d.stageId === id);
    const snap = clone(s);
    if (!deals.length) {
      const ok = await confirmDialog({ title: 'Supprimer la colonne ?', text: 'La colonne « ' + (s.name || '') + ' » est vide et sera supprimée.', confirm: 'Supprimer', danger: true });
      if (!ok) return;
      await remove('stages', id);
      pushUndo('Colonne supprimée', () => put('stages', snap));
      return;
    }
    const others = db.stages.filter((x) => x.id !== id);
    if (!others.length) { toast('Impossible : c\'est la seule colonne et elle contient des affaires.', { error: true }); return; }
    const v = await formDialog({
      title: 'Colonne non vide',
      text: 'La colonne « ' + (s.name || '') + ' » contient ' + plural(deals.length, 'affaire', 'affaires') + '. Déplacez-les avant de la supprimer.',
      fields: [{ name: 'to', label: 'Déplacer les affaires vers', type: 'select', value: others[0].id, options: others.map((o) => [o.id, o.name || 'Sans nom']) }],
      submit: 'Déplacer et supprimer', danger: true
    });
    if (!v) return;
    const to = db.stageById.get(v.to);
    if (!to) return;
    const target = dealsInStage(to.id, db, true);
    let o = target.length ? num(target[target.length - 1].order) : 0;
    const before = deals.map((d) => ({ id: d.id, stageId: d.stageId, order: d.order, wonAt: d.wonAt || null, lostAt: d.lostAt || null, lostReason: d.lostReason || '' }));
    await writeMany(async () => {
      const ps = deals.sort((a, b) => num(a.order) - num(b.order)).map((d) => {
        o += 1;
        return patchRaw('deals', d.id, Object.assign({ stageId: to.id, order: o }, outcomeFields(d, to, to.kind === 'lost' ? (d.lostReason || 'Autre') : null)));
      });
      ps.push(removeRaw('stages', id));
      await Promise.all(ps);
    });
    pushUndo('Colonne supprimée', async () => {
      await writeMany(async () => {
        await Promise.all([putRaw('stages', snap)].concat(before.map((b) => { const id2 = b.id; const p = Object.assign({}, b); delete p.id; return patchRaw('deals', id2, p); })));
      });
    });
  }

  /* ---------- Menu de colonne (popover) ---------- */

  function columnMenuHTML(s) {
    const st = DB().stages;
    const i = st.findIndex((x) => x.id === s.id);
    const wip = s.wipLimit != null && s.wipLimit !== '' ? s.wipLimit : null;
    return '<div class="menu" role="none">' +
      '<button class="menu-item" type="button" role="menuitem" data-pop="rename">' + icon('note') + 'Renommer</button>' +
      '<button class="menu-item" type="button" role="menuitem" data-pop="color">' + icon('tag') + 'Couleur : ' + esc(COLOR_NAMES[s.color] || 'Ardoise') + '</button>' +
      '<button class="menu-item" type="button" role="menuitem" data-pop="kind">' + icon('flag') + 'Type : ' + esc(KINDS[s.kind || 'open']) + '</button>' +
      '<button class="menu-item" type="button" role="menuitem" data-pop="prob">' + icon('chart') + 'Probabilité : ' + esc(num(s.probability)) + ' %</button>' +
      '<button class="menu-item" type="button" role="menuitem" data-pop="wip">' + icon('filter') + 'Limite WIP : ' + (wip ? esc(wip) : 'aucune') + '</button>' +
      '<hr class="menu-sep">' +
      '<button class="menu-item" type="button" role="menuitem" data-pop="left"' + (i <= 0 ? ' disabled' : '') + '>' + icon('chevron-left') + 'Déplacer à gauche</button>' +
      '<button class="menu-item" type="button" role="menuitem" data-pop="right"' + (i >= st.length - 1 ? ' disabled' : '') + '>' + icon('chevron-right') + 'Déplacer à droite</button>' +
      '<hr class="menu-sep">' +
      '<button class="menu-item is-danger" type="button" role="menuitem" data-pop="delete">' + icon('trash') + 'Supprimer</button>' +
      '</div>';
  }
  function popFormHTML(label, name, type, value, extra) {
    return '<form class="popover-form" data-pop-form="' + name + '"><div class="field"><label class="field-label" for="popIn">' + esc(label) + '</label>' +
      '<input class="input" id="popIn" name="v" type="' + type + '" value="' + esc(value == null ? '' : value) + '"' + (extra || '') + ' autocomplete="off"></div>' +
      '<div class="modal-actions"><button class="btn btn-ghost btn-sm" type="button" data-pop="back">Retour</button><button class="btn btn-primary btn-sm" type="submit">Enregistrer</button></div></form>';
  }
  function swatchesHTML(sel, attr) {
    return '<div class="swatches" role="group" aria-label="Couleur">' + STAGE_COLORS.map((c) =>
      '<button class="swatch" type="button" ' + attr + '="' + c + '" aria-pressed="' + (c === sel) + '" aria-label="' + esc(COLOR_NAMES[c]) + '" title="' + esc(COLOR_NAMES[c]) + '" style="--sw:var(--st-' + c + ')"></button>').join('') + '</div>';
  }
  function openColumnMenu(btn, stageId) {
    const s = DB().stageById.get(stageId);
    if (!s || !canEdit()) return;
    openPopover(btn, columnMenuHTML(s), { data: { stageId } });
    popover.el.setAttribute('aria-label', 'Options de la colonne ' + (s.name || ''));
  }
  async function onPopAction(act, el) {
    if (!popover) return;
    const sid = popover.data.stageId;
    const s = DB().stageById.get(sid);
    if (!s) { closePopover(); return; }
    switch (act) {
      case 'back': setPopoverHTML(columnMenuHTML(s)); break;
      case 'rename': setPopoverHTML(popFormHTML('Nom de la colonne', 'name', 'text', s.name)); { const i = $('#popIn'); if (i) i.select(); } break;
      case 'prob': setPopoverHTML(popFormHTML('Probabilité par défaut (%)', 'probability', 'number', num(s.probability), ' min="0" max="100" step="5" inputmode="numeric"')); break;
      case 'wip': setPopoverHTML(popFormHTML('Limite WIP (vide = aucune)', 'wipLimit', 'number', s.wipLimit == null ? '' : s.wipLimit, ' min="0" step="1" inputmode="numeric"')); break;
      case 'color': setPopoverHTML(swatchesHTML(s.color, 'data-pop-color') + '<div class="menu"><button class="menu-item" type="button" data-pop="back">' + icon('chevron-left') + 'Retour</button></div>'); break;
      case 'kind':
        setPopoverHTML('<div class="menu">' + Object.keys(KINDS).map((k) => '<button class="menu-item" type="button" role="menuitemradio" aria-checked="' + ((s.kind || 'open') === k) + '" data-pop-kind="' + k + '">' + icon(k === 'won' ? 'trophy' : k === 'lost' ? 'x-circle' : 'board') + esc(KINDS[k]) + ((s.kind || 'open') === k ? icon('check') : '') + '</button>').join('') + '<hr class="menu-sep"><button class="menu-item" type="button" data-pop="back">' + icon('chevron-left') + 'Retour</button></div>');
        break;
      case 'left': closePopover(); await moveStage(sid, -1); break;
      case 'right': closePopover(); await moveStage(sid, 1); break;
      case 'delete': closePopover(); await deleteStage(sid); break;
      case 'color-set': closePopover(true); await updateStage(sid, { color: el.getAttribute('data-pop-color') }); break;
      case 'kind-set': closePopover(true); await updateStage(sid, { kind: el.getAttribute('data-pop-kind') }); break;
      default: break;
    }
  }
  async function onPopSubmit(form) {
    if (!popover) return;
    const sid = popover.data.stageId;
    const name = form.getAttribute('data-pop-form');
    const raw = String(form.elements.v.value || '').trim();
    let val;
    if (name === 'name') { if (!raw) return; val = raw; }
    else if (name === 'probability') val = clamp(Math.round(num(raw, 0)), 0, 100);
    else if (name === 'wipLimit') val = raw === '' || num(raw, 0) <= 0 ? null : Math.round(num(raw));
    closePopover(true);
    await updateStage(sid, { [name]: val });
  }

  /* =====================================================================
   * 12. COMPOSANTS PARTAGÉS : CHRONOLOGIE, COMPOSITEUR, MINI-LISTES
   * ===================================================================== */

  function actAuthor(a, db) { const m = db.memberById.get(a.authorId); return m ? memberShort(m) : 'Équipe'; }

  function tlItemHTML(a, db, opts) {
    opts = opts || {};
    const type = ACT_TYPES[a.type] ? a.type : 'note';
    let h = '<li class="tl-item" data-type="' + type + '" data-id="' + esc(a.id) + '"><span class="tl-icon">' + icon(ACT_ICONS[type]) + '</span><div class="tl-body"><div class="tl-head">';
    h += '<strong>' + esc(actAuthor(a, db)) + '</strong><span class="tl-type">' + esc(ACT_TYPES[type]) + '</span>';
    h += '<time class="muted" datetime="' + esc(a.createdAt || '') + '" title="' + esc(fmtFull(a.createdAt)) + '">' + esc(relTime(a.createdAt) || '') + '</time>';
    if (type === 'tache') {
      const late = !a.done && a.dueDate && daysFromToday(a.dueDate) < 0;
      if (a.dueDate) h += '<time class="task-due' + (late ? ' is-overdue' : '') + '" datetime="' + esc(a.dueDate) + '">échéance ' + esc(relDay(a.dueDate)) + '</time>';
      h += '<input class="task-check" type="checkbox" data-change="task-toggle" data-id="' + esc(a.id) + '"' + (a.done ? ' checked' : '') + (canEdit() ? '' : ' disabled') + ' aria-label="Tâche faite">';
    }
    if (opts.ctx) {
      const deal = a.dealId && db.dealById.get(a.dealId);
      const comp = a.companyId && db.companyById.get(a.companyId);
      if (deal) h += '<button class="link-btn" type="button" data-action="open-deal" data-id="' + esc(deal.id) + '">' + esc(deal.title || 'Affaire') + '</button>';
      else if (comp) h += '<button class="link-btn" type="button" data-action="open-company" data-id="' + esc(comp.id) + '">' + esc(comp.name || 'Entreprise') + '</button>';
    }
    if (canEdit()) h += '<button class="icon-btn tl-del" type="button" data-action="act-del" data-id="' + esc(a.id) + '" aria-label="Supprimer cette activité">' + icon('trash') + '</button>';
    h += '</div><p class="tl-text">' + esc(a.text || '') + '</p></div></li>';
    return h;
  }
  function timelineHTML(acts, db, opts) {
    if (!acts.length) return '<li class="tl-item tl-empty"><div class="tl-body"><p class="tl-text muted">' + esc((opts && opts.empty) || 'Aucune activité pour le moment.') + '</p></div></li>';
    return acts.map((a) => tlItemHTML(a, db, opts)).join('');
  }
  function byCreatedDesc(a, b) { return String(b.createdAt || '').localeCompare(String(a.createdAt || '')); }

  function composerDraft(key) {
    if (!S.drafts.composer[key]) S.drafts.composer[key] = { type: 'note', text: '', due: '', done: false };
    return S.drafts.composer[key];
  }
  function composerHTML(key) {
    const dr = composerDraft(key);
    const ph = { note: 'Ajouter une note…', appel: 'Compte rendu de l\'appel…', email: 'Résumé de l\'e-mail…', reunion: 'Compte rendu de la réunion…', tache: 'Tâche à faire…' };
    return '<div class="seg" role="group" aria-label="Type d\'activité">' + Object.keys(ACT_TYPES).map((t) =>
      '<button class="seg-btn" type="button" data-action="composer-type" data-key="' + esc(key) + '" data-type="' + t + '" aria-pressed="' + (dr.type === t) + '">' + icon(ACT_ICONS[t]) + esc(ACT_TYPES[t]) + '</button>').join('') + '</div>' +
      '<textarea class="input autosize" rows="2" data-fk="cmp-' + esc(key) + '" data-draft="composer" data-key="' + esc(key) + '" placeholder="' + esc(ph[dr.type]) + '" aria-label="' + esc(ph[dr.type]) + '">' + esc(dr.text) + '</textarea>' +
      '<div class="composer-actions">' +
      (dr.type === 'tache'
        ? '<input class="input" type="date" data-fk="cmpd-' + esc(key) + '" data-draft="composerDue" data-key="' + esc(key) + '" value="' + esc(dr.due) + '" aria-label="Échéance">' +
          '<label class="chip"><input type="checkbox" data-draft="composerDone" data-key="' + esc(key) + '"' + (dr.done ? ' checked' : '') + '> Faite</label>'
        : '') +
      '<button class="btn btn-primary btn-sm" type="button" data-action="composer-add" data-key="' + esc(key) + '">Ajouter</button></div>';
  }
  function renderComposer(host, key) {
    if (!host) return;
    if (!canEdit()) { host.hidden = true; host.innerHTML = ''; return; }
    host.hidden = false;
    setHTML(host, composerHTML(key));
  }
  /** Contexte de liaison d'une activité selon la clé du compositeur. */
  function composerLinks(key) {
    const [kind, id] = key.split(':');
    const db = DB();
    if (kind === 'deal') { const d = db.dealById.get(id); return { dealId: id, companyId: d ? d.companyId || null : null, contactId: d ? d.contactId || null : null }; }
    if (kind === 'company') return { companyId: id };
    if (kind === 'contact') { const c = db.contactById.get(id); return { contactId: id, companyId: c ? c.companyId || null : null }; }
    return {};
  }
  async function submitComposer(key) {
    const dr = composerDraft(key);
    const text = String(dr.text || '').trim();
    if (!text) {
      const ta = $('[data-draft="composer"][data-key="' + cssEsc(key) + '"]');
      if (ta) ta.focus();
      return;
    }
    const f = Object.assign({ type: dr.type, text }, composerLinks(key));
    if (dr.type === 'tache') { f.dueDate = /^\d{4}-\d{2}-\d{2}$/.test(dr.due) ? dr.due : ''; f.done = !!dr.done; }
    S.drafts.composer[key] = { type: dr.type, text: '', due: '', done: false };
    await addActivity(f);
    const ta = $('[data-draft="composer"][data-key="' + cssEsc(key) + '"]');
    if (ta) { ta.value = ''; autosize(ta); ta.focus(); }
  }

  function miniDealHTML(d, db) {
    const st = stageOf(d, db);
    const sub = [st && st.name, d.closeDate && fmtDateShort(d.closeDate), d.archived && 'archivée'].filter(Boolean).join(' · ');
    return '<li class="mini-item" tabindex="0" role="button" data-action="open-deal" data-id="' + esc(d.id) + '"><strong>' + esc(d.title || 'Sans titre') + '</strong><span class="muted">' + esc(sub) + '</span><span class="money">' + esc(money(d.amount)) + '</span></li>';
  }
  function miniEmpty(text) { return '<li class="mini-item is-empty"><span class="muted">' + esc(text) + '</span></li>'; }

  /* =====================================================================
   * 13. FICHE AFFAIRE (dialogue)
   * ===================================================================== */

  function dealEntry() { return layers.find((l) => l.kind === 'deal') || null; }

  function field(label, ctl, id, hint) {
    return '<div class="field">' + (id ? '<label class="field-label" for="' + id + '">' + esc(label) + '</label>' : '<span class="field-label">' + esc(label) + '</span>') + ctl + (hint || '') + '</div>';
  }

  function dealModalHTML(d) {
    const id = esc(d.id);
    const de = (f) => ' data-edit="deals:' + f + '" data-id="' + id + '" data-fk="m-' + f + '"';
    return '<header class="modal-head">' +
      '<div class="modal-crumb" id="mCrumb"></div>' +
      '<textarea class="title-input autosize" id="mTitle" rows="1" maxlength="300" aria-label="Titre de l\'affaire" data-live' + de('title') + '></textarea>' +
      '<span class="saved" id="mSaved" data-on="false" aria-live="polite">Enregistré</span>' +
      '<button class="icon-btn modal-close" type="button" data-close aria-label="Fermer">' + icon('close') + '</button>' +
      '</header><div class="modal-body"><div class="modal-main">' +
      '<section class="block"><h3 class="block-title">' + icon('note') + 'Description</h3><textarea class="input autosize" rows="3" placeholder="Contexte, besoin, enjeux, interlocuteurs…" aria-label="Description" data-live' + de('description') + '></textarea></section>' +
      '<section class="block block-checklist" id="mChecklist"></section>' +
      '<section class="block block-activity"><h3 class="block-title">' + icon('activity') + 'Activité</h3><div class="composer" id="mComposer"></div><ol class="timeline" id="mTimeline"></ol></section>' +
      '</div><aside class="modal-side" id="mSide">' +
      field('Étape', '<select class="select" id="mStage"' + de('stageId') + '></select>', 'mStage') +
      '<div class="field-row">' +
      field('Montant (€ HT)', '<input class="input money" id="mAmount" type="number" min="0" step="100" inputmode="decimal"' + de('amount') + '>', 'mAmount') +
      field('Probabilité (%)', '<input class="input" id="mProb" type="number" min="0" max="100" step="5" inputmode="numeric"' + de('probability') + '>', 'mProb') +
      '</div><p class="field-hint" id="mWeighted"></p>' +
      field('Date de clôture', '<input class="input" id="mClose" type="date"' + de('closeDate') + '>', 'mClose') +
      field('Responsable', '<select class="select" id="mOwner"' + de('ownerId') + '></select>', 'mOwner') +
      field('Priorité', '<select class="select" id="mPrio"' + de('priority') + '>' + optionList(Object.keys(PRIOS).map((k) => [k, PRIOS[k]]), d.priority || 'normal') + '</select>', 'mPrio') +
      field('Offre', '<select class="select" id="mOffer"' + de('offer') + '>' + optionList([['', '—']].concat(OFFERS.map((o) => [o, o])), d.offer) + '</select>', 'mOffer') +
      field('Source', '<select class="select" id="mSource"' + de('source') + '>' + optionList([['', '—']].concat(SOURCES.map((o) => [o, o])), d.source) + '</select>', 'mSource') +
      field('Entreprise', '<select class="select" id="mCompany"' + de('companyId') + '></select><div id="mCompanyExtra"></div>', 'mCompany') +
      field('Contact', '<select class="select" id="mContact"' + de('contactId') + '></select><div id="mContactExtra"></div>', 'mContact') +
      '<div class="field"><span class="field-label" id="mLabelsL">Étiquettes</span><div class="label-picker" id="mLabels" role="group" aria-labelledby="mLabelsL"></div></div>' +
      '<div class="side-actions" id="mActions"></div>' +
      '</aside></div>';
  }

  function openDeal(id, opts) {
    opts = opts || {};
    const d = DB().dealById.get(id);
    if (!d) { toast('Affaire introuvable.'); return; }
    const cur = dealEntry();
    if (cur) {
      if (cur.data.dealId === id) { $('#mTitle', cur.el).focus(); return; }
      closeLayer(cur);
    }
    closePopover();
    S.openDealId = id;
    S.newDealInline = null;
    S.editCheck = null;
    const entry = openLayer('deal', 'modal-deal', dealModalHTML(d), {
      labelledby: 'mTitle', focus: opts.selectTitle ? '#mTitle' : '.modal-close', data: { dealId: id },
      returnFocus: opts.returnFocus,
      onClose: () => { flushLive(); S.openDealId = null; S.newDealInline = null; S.editCheck = null; }
    });
    fillDeal(entry, true);
    if (opts.selectTitle) requestAnimationFrame(() => { const t = $('#mTitle'); if (t) { t.focus(); t.select(); } });
  }
  function closeDealModal() { const e = dealEntry(); if (e) closeLayer(e); }

  function setOptions(sel, pairs, value) {
    if (!sel || sel === document.activeElement) return;
    const html = optionList(pairs, value);
    if (sel._opts !== html) { sel.innerHTML = html; sel._opts = html; }
    const v = value == null ? '' : String(value);
    if (sel.value !== v) sel.value = v;
  }

  function fillDeal(entry, first) {
    const id = entry.data.dealId;
    const db = DB();
    const d = db.dealById.get(id);
    const root = entry.el;
    if (!d) {
      closeLayer(entry);
      if (!first) toast('Cette affaire a été supprimée.');
      return;
    }
    const st = stageOf(d, db);
    const kind = kindOf(d, db);
    const edit = canEdit();
    // Fil d'Ariane
    const crumb = $('#mCrumb', root);
    const ch = 'Pipeline ' + icon('chevron-right') + ' <span>' + esc(st ? st.name : 'Sans étape') + '</span>' +
      (d.archived ? ' <span class="badge">Archivée</span>' : '') +
      (kind === 'won' && d.wonAt ? ' <span class="badge">Gagnée ' + esc(fmtDateShort(d.wonAt)) + '</span>' : '') +
      (kind === 'lost' ? ' <span class="badge">Perdue' + (d.lostReason ? ' · ' + esc(d.lostReason) : '') + '</span>' : '');
    if (crumb.innerHTML !== ch) crumb.innerHTML = ch;
    root.style.setProperty('--stage', stageVar(st));
    root.dataset.kind = kind;
    // Listes de choix
    setOptions($('#mStage', root), db.stages.map((s) => [s.id, s.name || 'Sans nom']), d.stageId);
    setOptions($('#mOwner', root), [['', 'Non attribué']].concat(db.members.map((m) => [m.id, m.name || 'Sans nom'])), d.ownerId || '');
    const comps = db.companies.slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'fr'));
    setOptions($('#mCompany', root), [['', 'Aucune']].concat(comps.map((c) => [c.id, c.name || 'Sans nom'])).concat(edit ? [['__new', 'Nouvelle entreprise…']] : []), d.companyId || '');
    const contacts = db.contacts.filter((c) => !d.companyId || c.companyId === d.companyId || c.id === d.contactId)
      .sort((a, b) => contactName(a).localeCompare(contactName(b), 'fr'));
    setOptions($('#mContact', root), [['', 'Aucun']].concat(contacts.map((c) => [c.id, contactName(c) + (c.role ? ' — ' + c.role : '')])).concat(edit ? [['__new', 'Nouveau contact…']] : []), d.contactId || '');
    // Champs simples
    syncFields(root, (f) => {
      if (f === 'probability') return d.probability == null ? '' : d.probability;
      if (f === 'amount') return d.amount ? d.amount : (d.amount === 0 ? '' : d.amount);
      if (f === 'companyId' || f === 'contactId' || f === 'ownerId' || f === 'stageId') return undefined; // gérés par setOptions
      return d[f] == null ? '' : d[f];
    });
    $$('select[data-edit]', root).forEach((s) => { s.disabled = !edit; });
    const prob = $('#mProb', root);
    if (prob) prob.placeholder = String(st ? num(st.probability) : 0);
    const wEl = $('#mWeighted', root);
    const wTxt = 'Pondéré : ' + money(weighted(d, db)) + ' (' + effProb(d, db) + ' %' + (d.probability == null ? ', celle de l\'étape' : '') + ')';
    if (wEl.textContent !== wTxt) wEl.textContent = wTxt;
    // Entreprise : lien ou mini-formulaire
    const cx = $('#mCompanyExtra', root);
    let cxh = '';
    if (S.newDealInline === 'company' && edit) cxh = '<form class="check-add" data-form="inline-company" data-id="' + esc(d.id) + '"><input class="input" data-fk="m-newco" placeholder="Nom de l\'entreprise" aria-label="Nom de la nouvelle entreprise" required><button class="btn btn-sm" type="submit">Créer</button><button class="icon-btn" type="button" data-action="inline-cancel" aria-label="Annuler">' + icon('close') + '</button></form>';
    else if (d.companyId && db.companyById.has(d.companyId)) cxh = '<p class="field-hint"><button class="link-btn" type="button" data-action="open-company" data-id="' + esc(d.companyId) + '">Ouvrir l\'entreprise</button></p>';
    if (cx._h !== cxh) { setHTML(cx, cxh); cx._h = cxh; }
    const kx = $('#mContactExtra', root);
    let kxh = '';
    const ct = db.contactById.get(d.contactId);
    if (S.newDealInline === 'contact' && edit) kxh = '<form class="check-add" data-form="inline-contact" data-id="' + esc(d.id) + '"><input class="input" data-fk="m-newct" placeholder="Prénom Nom" aria-label="Nom du nouveau contact" required><button class="btn btn-sm" type="submit">Créer</button><button class="icon-btn" type="button" data-action="inline-cancel" aria-label="Annuler">' + icon('close') + '</button></form>';
    else if (ct) kxh = '<p class="field-hint">' + esc([ct.email, ct.phone].filter(Boolean).join(' · ')) + ' <button class="link-btn" type="button" data-action="open-contact" data-id="' + esc(ct.id) + '">Fiche contact</button></p>';
    if (kx._h !== kxh) { setHTML(kx, kxh); kx._h = kxh; }
    // Étiquettes
    const lp = $('#mLabels', root);
    const lph = db.labels.length ? db.labels.map((l) => {
      const on = (d.labels || []).includes(l.id);
      return '<button class="label' + (on ? ' is-on' : '') + '" type="button" aria-pressed="' + on + '" data-action="deal-label" data-id="' + esc(l.id) + '" data-fk="lab-' + esc(l.id) + '" style="--label:' + esc(safeColor(l.color)) + '"' + (edit ? '' : ' disabled') + '>' + esc(l.name || 'Sans nom') + '</button>';
    }).join('') : '<span class="muted">Aucune étiquette (voir Réglages)</span>';
    if (lp._h !== lph) { setHTML(lp, lph); lp._h = lph; }
    // Actions
    const acts = $('#mActions', root);
    let ah = '';
    if (edit) {
      ah += '<button class="btn btn-won" type="button" data-action="deal-won"' + (kind === 'won' ? ' disabled' : '') + '>' + icon('trophy') + 'Gagné</button>';
      ah += '<button class="btn btn-lost" type="button" data-action="deal-lost"' + (kind === 'lost' ? ' disabled' : '') + '>' + icon('x-circle') + 'Perdu</button>';
      if (kind !== 'open') ah += '<button class="btn btn-ghost" type="button" data-action="deal-reopen">' + icon('undo') + 'Rouvrir</button>';
      ah += '<button class="btn btn-ghost" type="button" data-action="deal-dup">' + icon('copy') + 'Dupliquer</button>';
      ah += '<button class="btn btn-ghost" type="button" data-action="deal-archive">' + icon('archive') + (d.archived ? 'Désarchiver' : 'Archiver') + '</button>';
    }
    ah += '<button class="btn btn-ghost" type="button" data-action="deal-copy">' + icon('copy') + 'Copier le résumé</button>';
    if (edit) ah += '<button class="btn btn-danger" type="button" data-action="deal-del">' + icon('trash') + 'Supprimer</button>';
    if (acts._h !== ah) { setHTML(acts, ah); acts._h = ah; }
    // Checklist, compositeur, chronologie
    renderChecklist(root, d);
    const cmp = $('#mComposer', root);
    if (first || cmp._ro !== edit) { renderComposer(cmp, 'deal:' + d.id); cmp._ro = edit; }
    const tl = $('#mTimeline', root);
    const tlh = timelineHTML((db.actsByDeal.get(d.id) || []).slice().sort(byCreatedDesc), db, { empty: 'Aucune activité. Notez un appel, un e-mail ou une tâche ci-dessus.' });
    if (tl._h !== tlh) { setHTML(tl, tlh); tl._h = tlh; }
    autosizeAll(root);
  }

  function renderChecklist(root, d) {
    const host = $('#mChecklist', root);
    const ck = d.checklist || [];
    const done = ck.filter((x) => x.done).length;
    const pct = ck.length ? Math.round(done / ck.length * 100) : 0;
    const edit = canEdit();
    let h = '<h3 class="block-title">' + icon('checklist') + 'Checklist <span class="muted">' + done + '/' + ck.length + '</span></h3>';
    h += '<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '" aria-label="Progression de la checklist"><span style="width:' + pct + '%"></span></div>';
    h += '<ul class="checklist">' + ck.map((it) => {
      const cid = 'ck-' + esc(it.id);
      if (S.editCheck === it.id && edit) {
        return '<li class="check-item' + (it.done ? ' is-done' : '') + '" data-item-id="' + esc(it.id) + '"><input type="checkbox" id="' + cid + '"' + (it.done ? ' checked' : '') + ' data-change="check-toggle" data-id="' + esc(it.id) + '"><input class="input" data-fk="ck-edit-' + esc(it.id) + '" data-check-edit="' + esc(it.id) + '" value="' + esc(it.text) + '" aria-label="Modifier l\'élément"><button class="icon-btn" type="button" data-action="check-del" data-id="' + esc(it.id) + '" aria-label="Supprimer l\'élément">' + icon('trash') + '</button></li>';
      }
      return '<li class="check-item' + (it.done ? ' is-done' : '') + '" data-item-id="' + esc(it.id) + '"><input type="checkbox" id="' + cid + '" data-fk="' + cid + '"' + (it.done ? ' checked' : '') + (edit ? '' : ' disabled') + ' data-change="check-toggle" data-id="' + esc(it.id) + '"><label class="check-text" for="' + cid + '" data-id="' + esc(it.id) + '" title="' + (edit ? 'Double-clic pour modifier' : '') + '">' + esc(it.text) + '</label>' +
        (edit ? '<button class="icon-btn" type="button" data-action="check-del" data-id="' + esc(it.id) + '" aria-label="Supprimer l\'élément">' + icon('trash') + '</button>' : '') + '</li>';
    }).join('') + '</ul>';
    if (edit) h += '<form class="check-add" data-form="check-add"><input class="input" data-fk="ck-add" placeholder="Ajouter un élément" aria-label="Ajouter un élément à la checklist" autocomplete="off"><button class="btn btn-sm" type="submit">Ajouter</button></form>';
    if (host._h === h) return;
    host._h = h;
    setHTML(host, h);
    if (S.editCheck) {
      const inp = $('[data-check-edit]', host);
      if (inp && document.activeElement !== inp) { inp.focus(); inp.select(); }
    }
  }

  let savedTimer = 0;
  function flashSaved() {
    const s = $('#mSaved') || $('.modal-drawer .saved');
    $$('.modal .saved').forEach((el) => el.setAttribute('data-on', 'true'));
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => { $$('.modal .saved').forEach((el) => el.setAttribute('data-on', 'false')); }, 1600);
    return s;
  }

  async function patchChecklist(dealId, fn) {
    const d = DB().dealById.get(dealId);
    if (!d) return;
    const list = clone(d.checklist || []);
    const next = fn(list);
    await patch('deals', dealId, { checklist: next || list });
    flashSaved();
  }

  function dealSummary(d) {
    const db = DB();
    const st = stageOf(d, db);
    const comp = db.companyById.get(d.companyId);
    const ct = db.contactById.get(d.contactId);
    const ow = db.memberById.get(d.ownerId);
    const lines = [
      d.title || 'Sans titre',
      'Étape : ' + (st ? st.name : '—') + (d.archived ? ' (archivée)' : ''),
      'Montant : ' + money(d.amount) + ' HT · probabilité ' + effProb(d, db) + ' % · pondéré ' + money(weighted(d, db)),
      d.closeDate ? 'Clôture prévue : ' + fmtDate(d.closeDate) : null,
      comp ? 'Entreprise : ' + comp.name : null,
      ct ? 'Contact : ' + contactName(ct) + (ct.role ? ' (' + ct.role + ')' : '') + (ct.email ? ' · ' + ct.email : '') + (ct.phone ? ' · ' + ct.phone : '') : null,
      ow ? 'Responsable : ' + ow.name : null,
      d.offer ? 'Offre : ' + d.offer : null,
      d.source ? 'Source : ' + d.source : null,
      (d.labels || []).length ? 'Étiquettes : ' + d.labels.map((id) => (db.labelById.get(id) || {}).name).filter(Boolean).join(', ') : null,
      d.description ? '\n' + d.description : null,
      (d.checklist || []).length ? '\nChecklist :\n' + d.checklist.map((i) => (i.done ? '[x] ' : '[ ] ') + i.text).join('\n') : null
    ];
    return lines.filter((x) => x !== null).join('\n');
  }

  /** Copie dans le presse-papiers (à appeler depuis un gestionnaire de clic). */
  async function copyText(text, okMsg) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        toast(okMsg || 'Copié dans le presse-papiers', { ms: 2500 });
        return true;
      }
      throw new Error('no clipboard');
    } catch (e) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed'; ta.style.opacity = '0'; ta.style.top = '0'; ta.style.left = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand && document.execCommand('copy');
        ta.remove();
        if (ok) { toast(okMsg || 'Copié dans le presse-papiers', { ms: 2500 }); return true; }
      } catch (e2) { /* ignore */ }
      toast('Copie impossible dans ce contexte.', { error: true });
      return false;
    }
  }

  /* =====================================================================
   * 14. TIROIRS ENTREPRISE / CONTACT
   * ===================================================================== */

  function openDrawer(type, id, opts) {
    const db = DB();
    const doc = type === 'company' ? db.companyById.get(id) : db.contactById.get(id);
    if (!doc) { toast(type === 'company' ? 'Entreprise introuvable.' : 'Contact introuvable.'); return; }
    const ex = layers.find((l) => l.kind === 'drawer' && l.data.type === type && l.data.id === id);
    if (ex) { if (ex !== topLayer()) { closeLayer(ex); } else { ex.el.focus(); return; } }
    const tid = 'dw-' + type + '-' + esc(id);
    const html = '<header class="modal-head"><div class="modal-crumb">' + (type === 'company' ? 'Entreprises' : 'Contacts') + ' ' + icon('chevron-right') + ' <span data-crumb></span></div>' +
      '<h2 class="modal-title" id="' + tid + '" data-title></h2><span class="saved" data-on="false" aria-live="polite">Enregistré</span>' +
      '<button class="icon-btn modal-close" type="button" data-close aria-label="Fermer">' + icon('close') + '</button></header>' +
      '<div class="modal-body">' + (type === 'company' ? companyDrawerBody(doc) : contactDrawerBody(doc)) + '</div>';
    const entry = openLayer('drawer', 'modal-drawer', html, { labelledby: tid, focus: '.modal-close', data: { type, id }, returnFocus: opts && opts.returnFocus });
    fillDrawer(entry, true);
  }

  function companyDrawerBody(c) {
    const id = esc(c.id);
    const de = (f) => ' data-edit="companies:' + f + '" data-id="' + id + '" data-fk="co-' + f + '"';
    return '<section class="block"><h3 class="block-title">' + icon('building') + 'Informations</h3>' +
      field('Nom', '<input class="input" id="coName" autocomplete="off"' + de('name') + '>', 'coName') +
      '<div class="field-row">' +
      field('Statut', '<select class="select" id="coStatus"' + de('status') + '>' + optionList(Object.keys(STATUSES).map((k) => [k, STATUSES[k]]), c.status) + '</select>', 'coStatus') +
      field('Taille', '<select class="select" id="coSize"' + de('size') + '>' + optionList([['', '—']].concat(SIZES.map((s) => [s, s + ' salariés'])), c.size) + '</select>', 'coSize') +
      '</div><div class="field-row">' +
      field('Secteur', '<input class="input" id="coSector" autocomplete="off"' + de('sector') + '>', 'coSector') +
      field('Ville', '<input class="input" id="coCity" autocomplete="off"' + de('city') + '>', 'coCity') +
      '</div>' +
      field('Site web', '<input class="input" id="coWeb" type="url" placeholder="https://…" autocomplete="off"' + de('website') + '>', 'coWeb', '<p class="field-hint" data-slot="web"></p>') +
      field('Notes', '<textarea class="input autosize" id="coNotes" rows="3"' + de('notes') + '></textarea>', 'coNotes') +
      '</section>' +
      '<section class="block"><h3 class="block-title">' + icon('users') + 'Contacts</h3><ul class="mini-list" data-slot="contacts"></ul><div data-slot="contacts-add"></div></section>' +
      '<section class="block"><h3 class="block-title">' + icon('board') + 'Affaires</h3><ul class="mini-list" data-slot="deals"></ul><div data-slot="deals-add"></div></section>' +
      '<section class="block block-activity"><h3 class="block-title">' + icon('activity') + 'Activité récente</h3><div class="composer" data-slot="composer"></div><ol class="timeline" data-slot="timeline"></ol></section>' +
      '<section class="block" data-slot="danger"></section>';
  }
  function contactDrawerBody(c) {
    const id = esc(c.id);
    const de = (f) => ' data-edit="contacts:' + f + '" data-id="' + id + '" data-fk="ct-' + f + '"';
    return '<section class="block"><h3 class="block-title">' + icon('user') + 'Coordonnées</h3>' +
      '<div class="field-row">' +
      field('Prénom', '<input class="input" id="ctFirst" autocomplete="off"' + de('firstName') + '>', 'ctFirst') +
      field('Nom', '<input class="input" id="ctLast" autocomplete="off"' + de('lastName') + '>', 'ctLast') +
      '</div>' +
      field('Fonction', '<input class="input" id="ctRole" autocomplete="off"' + de('role') + '>', 'ctRole') +
      field('Entreprise', '<select class="select" id="ctCompany"' + de('companyId') + '></select>', 'ctCompany', '<p class="field-hint" data-slot="company-link"></p>') +
      field('E-mail', '<input class="input" id="ctEmail" type="email" autocomplete="off"' + de('email') + '>', 'ctEmail', '<p class="field-hint" data-slot="email"></p>') +
      field('Téléphone', '<input class="input" id="ctPhone" type="tel" autocomplete="off"' + de('phone') + '>', 'ctPhone', '<p class="field-hint" data-slot="phone"></p>') +
      field('Notes', '<textarea class="input autosize" id="ctNotes" rows="3"' + de('notes') + '></textarea>', 'ctNotes') +
      '</section>' +
      '<section class="block"><h3 class="block-title">' + icon('board') + 'Affaires</h3><ul class="mini-list" data-slot="deals"></ul></section>' +
      '<section class="block block-activity"><h3 class="block-title">' + icon('activity') + 'Activité récente</h3><div class="composer" data-slot="composer"></div><ol class="timeline" data-slot="timeline"></ol></section>' +
      '<section class="block" data-slot="danger"></section>';
  }

  function slot(root, name, html) {
    const el = $('[data-slot="' + name + '"]', root);
    if (!el || el._h === html) return;
    el._h = html;
    setHTML(el, html);
  }

  function fillDrawer(entry, first) {
    const { type, id } = entry.data;
    const db = DB();
    const root = entry.el;
    const doc = type === 'company' ? db.companyById.get(id) : db.contactById.get(id);
    if (!doc) { closeLayer(entry); if (!first) toast(type === 'company' ? 'Cette entreprise a été supprimée.' : 'Ce contact a été supprimé.'); return; }
    const edit = canEdit();
    const title = type === 'company' ? (doc.name || 'Sans nom') : contactName(doc);
    const t = $('[data-title]', root);
    if (t.textContent !== title) t.textContent = title;
    const cr = $('[data-crumb]', root);
    const crt = type === 'company' ? (STATUSES[doc.status] || 'Prospect') : (companyName(doc.companyId, db) || 'Sans entreprise');
    if (cr.textContent !== crt) cr.textContent = crt;
    entry.el.setAttribute('aria-label', (type === 'company' ? 'Entreprise ' : 'Contact ') + title);
    syncFields(root, (f) => (f === 'companyId' ? undefined : (doc[f] == null ? '' : doc[f])));
    const key = type + ':' + id;
    if (type === 'company') {
      slot(root, 'web', isHttps(doc.website) ? '<a href="' + esc(String(doc.website).trim()) + '" target="_blank" rel="noopener">' + esc(String(doc.website).trim().replace(/^https:\/\//, '')) + '</a>' : (doc.website ? 'Lien actif seulement pour une adresse en https://' : ''));
      const cts = db.contacts.filter((c) => c.companyId === id).sort((a, b) => contactName(a).localeCompare(contactName(b), 'fr'));
      slot(root, 'contacts', cts.length ? cts.map((c) => '<li class="mini-item" tabindex="0" role="button" data-action="open-contact" data-id="' + esc(c.id) + '"><strong>' + esc(contactName(c)) + '</strong><span class="muted">' + esc([c.role, c.email].filter(Boolean).join(' · ')) + '</span><span>' + esc(c.phone || '') + '</span></li>').join('') : miniEmpty('Aucun contact.'));
      slot(root, 'contacts-add', edit ? '<button class="btn btn-sm btn-ghost" type="button" data-action="new-contact" data-company="' + esc(id) + '">' + icon('plus') + 'Ajouter un contact</button>' : '');
      const deals = db.deals.filter((d) => d.companyId === id).sort((a, b) => num(b.amount) - num(a.amount));
      slot(root, 'deals', deals.length ? deals.map((d) => miniDealHTML(d, db)).join('') : miniEmpty('Aucune affaire.'));
      slot(root, 'deals-add', edit && db.stages.length ? '<button class="btn btn-sm btn-ghost" type="button" data-action="new-deal-for" data-company="' + esc(id) + '">' + icon('plus') + 'Nouvelle affaire</button>' : '');
      const dealIds = new Set(deals.map((d) => d.id));
      const ctIds = new Set(cts.map((c) => c.id));
      const acts = db.activities.filter((a) => a.companyId === id || dealIds.has(a.dealId) || ctIds.has(a.contactId)).sort(byCreatedDesc).slice(0, 12);
      slot(root, 'timeline', timelineHTML(acts, db, { ctx: true, empty: 'Aucune activité récente.' }));
      slot(root, 'danger', edit ? '<button class="btn btn-danger" type="button" data-action="company-del" data-id="' + esc(id) + '">' + icon('trash') + 'Supprimer l\'entreprise</button>' : '');
    } else {
      const comps = db.companies.slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'fr'));
      setOptions($('#ctCompany', root), [['', 'Aucune']].concat(comps.map((c) => [c.id, c.name || 'Sans nom'])), doc.companyId || '');
      $('#ctCompany', root).disabled = !edit;
      slot(root, 'company-link', doc.companyId && db.companyById.has(doc.companyId) ? '<button class="link-btn" type="button" data-action="open-company" data-id="' + esc(doc.companyId) + '">Ouvrir l\'entreprise</button>' : '');
      slot(root, 'email', doc.email ? '<span>' + esc(doc.email) + '</span> <button class="link-btn" type="button" data-action="copy" data-text="' + esc(doc.email) + '">Copier</button>' : '');
      slot(root, 'phone', doc.phone ? '<span>' + esc(doc.phone) + '</span> <button class="link-btn" type="button" data-action="copy" data-text="' + esc(doc.phone) + '">Copier</button>' : '');
      const deals = db.deals.filter((d) => d.contactId === id).sort((a, b) => num(b.amount) - num(a.amount));
      slot(root, 'deals', deals.length ? deals.map((d) => miniDealHTML(d, db)).join('') : miniEmpty('Aucune affaire.'));
      const acts = db.activities.filter((a) => a.contactId === id).sort(byCreatedDesc).slice(0, 12);
      slot(root, 'timeline', timelineHTML(acts, db, { ctx: true, empty: 'Aucune activité récente.' }));
      slot(root, 'danger', edit ? '<button class="btn btn-danger" type="button" data-action="contact-del" data-id="' + esc(id) + '">' + icon('trash') + 'Supprimer le contact</button>' : '');
    }
    const cmp = $('[data-slot="composer"]', root);
    if (first || cmp._ro !== edit) { renderComposer(cmp, key); cmp._ro = edit; }
    autosizeAll(root);
  }

  async function deleteCompany(id) {
    const db = DB();
    const c = db.companyById.get(id);
    if (!c) return;
    const deals = db.deals.filter((d) => d.companyId === id);
    const cts = db.contacts.filter((x) => x.companyId === id);
    const acts = db.activities.filter((a) => a.companyId === id);
    const parts = [];
    if (deals.length) parts.push(plural(deals.length, 'affaire', 'affaires'));
    if (cts.length) parts.push(plural(cts.length, 'contact', 'contacts'));
    if (acts.length) parts.push(plural(acts.length, 'activité', 'activités'));
    const ok = await confirmDialog({
      title: 'Supprimer l\'entreprise ?',
      text: '« ' + (c.name || 'Sans nom') + ' » sera supprimée.' + (parts.length ? ' Ses ' + parts.join(', ') + ' seront conservés mais détachés (sans entreprise).' : ''),
      confirm: 'Supprimer', danger: true
    });
    if (!ok) return;
    const snap = clone(c);
    layers.filter((l) => l.kind === 'drawer' && l.data.type === 'company' && l.data.id === id).forEach((l) => closeLayer(l));
    await writeMany(async () => {
      const ps = [removeRaw('companies', id)];
      deals.forEach((d) => ps.push(patchRaw('deals', d.id, { companyId: null })));
      cts.forEach((x) => ps.push(patchRaw('contacts', x.id, { companyId: null })));
      acts.forEach((a) => ps.push(patchRaw('activities', a.id, { companyId: null })));
      await Promise.all(ps);
    });
    pushUndo('Entreprise supprimée', async () => {
      await writeMany(async () => {
        const ps = [putRaw('companies', snap)];
        deals.forEach((d) => ps.push(patchRaw('deals', d.id, { companyId: id })));
        cts.forEach((x) => ps.push(patchRaw('contacts', x.id, { companyId: id })));
        acts.forEach((a) => ps.push(patchRaw('activities', a.id, { companyId: id })));
        await Promise.all(ps);
      });
    });
  }

  async function deleteContact(id) {
    const db = DB();
    const c = db.contactById.get(id);
    if (!c) return;
    const deals = db.deals.filter((d) => d.contactId === id);
    const acts = db.activities.filter((a) => a.contactId === id);
    const ok = await confirmDialog({
      title: 'Supprimer le contact ?',
      text: '« ' + contactName(c) + ' » sera supprimé.' + (deals.length || acts.length ? ' Les affaires et activités liées seront conservées.' : ''),
      confirm: 'Supprimer', danger: true
    });
    if (!ok) return;
    const snap = clone(c);
    layers.filter((l) => l.kind === 'drawer' && l.data.type === 'contact' && l.data.id === id).forEach((l) => closeLayer(l));
    await writeMany(async () => {
      const ps = [removeRaw('contacts', id)];
      deals.forEach((d) => ps.push(patchRaw('deals', d.id, { contactId: null })));
      acts.forEach((a) => ps.push(patchRaw('activities', a.id, { contactId: null })));
      await Promise.all(ps);
    });
    pushUndo('Contact supprimé', async () => {
      await writeMany(async () => {
        const ps = [putRaw('contacts', snap)];
        deals.forEach((d) => ps.push(patchRaw('deals', d.id, { contactId: id })));
        acts.forEach((a) => ps.push(patchRaw('activities', a.id, { contactId: id })));
        await Promise.all(ps);
      });
    });
  }

  async function newCompanyDialog(open) {
    if (!canEdit()) return null;
    const v = await formDialog({
      title: 'Nouvelle entreprise',
      fields: [
        { name: 'name', label: 'Nom', required: true },
        { name: 'status', label: 'Statut', type: 'select', value: 'prospect', options: Object.keys(STATUSES).map((k) => [k, STATUSES[k]]) },
        { name: 'city', label: 'Ville', placeholder: 'Grenoble' }
      ],
      submit: 'Créer'
    });
    if (!v) return null;
    const c = { id: uid(), name: v.name, status: v.status || 'prospect', sector: '', city: v.city || '', website: '', size: '', notes: '' };
    await put('companies', c);
    if (open) openDrawer('company', c.id);
    return c;
  }
  async function newContactDialog(companyId, open) {
    if (!canEdit()) return null;
    const db = DB();
    const comps = db.companies.slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'fr'));
    const v = await formDialog({
      title: 'Nouveau contact',
      fields: [
        { name: 'firstName', label: 'Prénom' },
        { name: 'lastName', label: 'Nom', required: true },
        { name: 'role', label: 'Fonction' },
        { name: 'companyId', label: 'Entreprise', type: 'select', value: companyId || '', options: [['', 'Aucune']].concat(comps.map((c) => [c.id, c.name || 'Sans nom'])) },
        { name: 'email', label: 'E-mail', type: 'email' },
        { name: 'phone', label: 'Téléphone', type: 'tel' }
      ],
      submit: 'Créer'
    });
    if (!v) return null;
    const c = { id: uid(), firstName: v.firstName, lastName: v.lastName, role: v.role, companyId: v.companyId || null, email: v.email, phone: v.phone, notes: '' };
    await put('contacts', c);
    if (open) openDrawer('contact', c.id);
    return c;
  }

  /* =====================================================================
   * 15. PALETTE DE RECHERCHE ET AIDE
   * ===================================================================== */

  function openPalette() {
    const ex = layers.find((l) => l.kind === 'palette');
    if (ex) { $('.palette-input', ex.el).focus(); return; }
    const html = '<input class="palette-input" type="search" data-fk="pal" placeholder="Rechercher une affaire, une entreprise, un contact…" aria-label="Recherche globale" role="combobox" aria-expanded="true" aria-controls="palList" aria-autocomplete="list" autocomplete="off">' +
      '<ul class="palette-list" id="palList" role="listbox" aria-label="Résultats"></ul><div class="palette-empty" hidden>Aucun résultat</div>';
    const entry = openLayer('palette', 'modal-palette', html, { label: 'Recherche globale', focus: '.palette-input', data: { q: '', sel: 0, items: [] } });
    renderPalette(entry);
  }
  function paletteResults(q) {
    const db = DB();
    const nq = norm(q).trim();
    const out = [];
    const score = (hay) => { const h = norm(hay); if (!nq) return 1; const i = h.indexOf(nq); return i < 0 ? 0 : (i === 0 ? 3 : 2); };
    const deals = db.deals.slice().sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    deals.forEach((d) => {
      const comp = companyName(d.companyId, db);
      const s = Math.max(score(d.title) + 0.5, score(comp + ' ' + contactName(db.contactById.get(d.contactId))) ? 1 : 0);
      if (!nq || score(d.title) || score(comp + ' ' + contactName(db.contactById.get(d.contactId)))) {
        const st = stageOf(d, db);
        out.push({ kind: 'deal', id: d.id, label: 'Affaire', title: d.title || 'Sans titre', sub: [comp, st && st.name, money(d.amount)].filter(Boolean).join(' · ') + (d.archived ? ' · archivée' : ''), s: nq ? s : 1 });
      }
    });
    db.companies.forEach((c) => {
      if (!nq || score(c.name) || score([c.city, c.sector].join(' '))) out.push({ kind: 'company', id: c.id, label: 'Entreprise', title: c.name || 'Sans nom', sub: [STATUSES[c.status], c.city, c.sector].filter(Boolean).join(' · '), s: nq ? score(c.name) + 0.4 : 0.5 });
    });
    db.contacts.forEach((c) => {
      const n = contactName(c);
      if (!nq || score(n) || score([c.email, c.role, companyName(c.companyId, db)].join(' '))) out.push({ kind: 'contact', id: c.id, label: 'Contact', title: n, sub: [c.role, companyName(c.companyId, db), c.email].filter(Boolean).join(' · '), s: nq ? score(n) + 0.3 : 0.4 });
    });
    if (nq) out.sort((a, b) => b.s - a.s);
    return nq ? out.slice(0, 24) : out.filter((x) => x.kind === 'deal').slice(0, 8);
  }
  function renderPalette(entry) {
    const inp = $('.palette-input', entry.el);
    const list = $('.palette-list', entry.el);
    const items = paletteResults(inp.value);
    entry.data.items = items;
    entry.data.sel = clamp(entry.data.sel, 0, Math.max(0, items.length - 1));
    list.innerHTML = items.map((it, i) => '<li class="palette-item" role="option" id="pal-' + i + '" data-i="' + i + '" aria-selected="' + (i === entry.data.sel) + '"><span class="palette-kind">' + esc(it.label) + '</span><span class="palette-title">' + esc(it.title) + '</span><span class="palette-sub">' + esc(it.sub) + '</span></li>').join('');
    $('.palette-empty', entry.el).hidden = items.length > 0;
    if (items.length) inp.setAttribute('aria-activedescendant', 'pal-' + entry.data.sel); else inp.removeAttribute('aria-activedescendant');
  }
  function paletteMove(entry, delta) {
    const n = entry.data.items.length;
    if (!n) return;
    entry.data.sel = (entry.data.sel + delta + n) % n;
    $$('.palette-item', entry.el).forEach((li, i) => li.setAttribute('aria-selected', String(i === entry.data.sel)));
    const cur = $('#pal-' + entry.data.sel, entry.el);
    if (cur) cur.scrollIntoView({ block: 'nearest' });
    $('.palette-input', entry.el).setAttribute('aria-activedescendant', 'pal-' + entry.data.sel);
  }
  function paletteChoose(entry, i) {
    const it = entry.data.items[i == null ? entry.data.sel : i];
    if (!it) return;
    closeLayer(entry);
    if (it.kind === 'deal') openDeal(it.id);
    else openDrawer(it.kind, it.id);
  }

  function openHelp() {
    if (layers.find((l) => l.kind === 'help')) return;
    const row = (keys, txt) => '<dt>' + keys.map((k) => '<kbd class="kbd">' + esc(k) + '</kbd>').join(' ') + '</dt><dd>' + esc(txt) + '</dd>';
    const html = '<header class="modal-head"><h2 class="modal-title" id="helpT">Raccourcis clavier</h2><button class="icon-btn modal-close" type="button" data-close aria-label="Fermer">' + icon('close') + '</button></header>' +
      '<dl class="shortcuts">' +
      row(['N'], 'Nouvelle affaire') + row(['/'], 'Rechercher') + row(['Ctrl', 'K'], 'Recherche globale') + row(['Ctrl', 'Z'], 'Annuler la dernière action') +
      row(['Échap'], 'Fermer la fenêtre ou annuler le glisser') + row(['?'], 'Afficher cette aide') + row(['Tab'], 'Parcourir les cartes') +
      row(['Entrée'], 'Ouvrir la carte sélectionnée') + row(['Alt', '←', '→'], 'Déplacer la carte vers l\'étape voisine') + row(['Alt', '↑', '↓'], 'Déplacer la carte dans sa colonne') +
      '</dl><div class="modal-actions"><button class="btn btn-primary" type="button" data-close>Compris</button></div>';
    openLayer('help', 'modal-confirm', html, { labelledby: 'helpT' });
  }

  /** Met à jour les calques ouverts après un changement de données. */
  function updateLayers() {
    layers.slice().forEach((l) => {
      if (!document.contains(l.el)) return;
      if (l.kind === 'deal') fillDeal(l, false);
      else if (l.kind === 'drawer') fillDrawer(l, false);
      else if (l.kind === 'palette') renderPalette(l);
    });
  }

  /* =====================================================================
   * 16. VUES TABULAIRES : ENTREPRISES, CONTACTS
   * ===================================================================== */

  function loadingHTML(title) {
    return '<div class="view-head"><div class="view-titles"><h1 class="view-title">' + esc(title) + '</h1><p class="view-sub">Chargement…</p></div></div>' +
      '<div class="panel" aria-busy="true"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>';
  }
  function emptyHTML(title, text, actions) {
    return '<div class="empty"><h2 class="empty-title">' + esc(title) + '</h2><p class="empty-text">' + esc(text) + '</p>' + (actions ? '<div class="empty-actions">' + actions + '</div>' : '') + '</div>';
  }
  function noPipelineHTML(title) {
    return '<div class="view-head"><div class="view-titles"><h1 class="view-title">' + esc(title) + '</h1></div></div>' +
      emptyHTML('Le CRM est vide', 'Créez le pipeline ou chargez les données d\'exemple depuis l\'accueil.', '<a class="btn btn-primary" href="#pipeline">Aller au pipeline</a>');
  }
  /** Construit la structure de vue (tête + zone de liste) une seule fois, puis met à jour les parties. */
  function ensureFrame(sec, key, html) {
    if (sec._frame === key && sec.firstElementChild) return false;
    sec.innerHTML = html;
    sec._frame = key;
    return true;
  }
  function thSort(label, key, state, isNum) {
    const on = state.sort === key;
    return '<th scope="col"' + (isNum ? ' class="num"' : '') + (on ? ' aria-sort="' + (state.dir > 0 ? 'ascending' : 'descending') + '"' : '') + '><button class="th-sort" type="button" data-sort="' + key + '" data-fk="sort-' + key + '"' + (on ? ' aria-sort="' + (state.dir > 0 ? 'ascending' : 'descending') + '"' : '') + '>' + esc(label) + '</button></th>';
  }
  function cmp(a, b) {
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    return String(a == null ? '' : a).localeCompare(String(b == null ? '' : b), 'fr', { sensitivity: 'base', numeric: true });
  }

  function companyStats(db) {
    const m = new Map();
    db.companies.forEach((c) => m.set(c.id, { open: 0, openAmt: 0, won: 0 }));
    db.deals.forEach((d) => {
      const s = m.get(d.companyId);
      if (!s) return;
      const k = kindOf(d, db);
      if (k === 'open' && !d.archived) { s.open++; s.openAmt += d.amount; }
      if (k === 'won') s.won += d.amount;
    });
    return m;
  }

  function renderCompanies() {
    const sec = section('entreprises');
    if (!sec) return;
    if (!READY()) { sec._frame = null; sec.innerHTML = loadingHTML('Entreprises'); return; }
    const db = DB();
    const st = S.companies;
    ensureFrame(sec, 'companies',
      '<div class="view-head"><div class="view-titles"><h1 class="view-title">Entreprises</h1><p class="view-sub" data-part="sub"></p></div>' +
      '<div class="toolbar" data-part="tools"></div></div><div data-part="list"></div>');
    const stats = companyStats(db);
    const q = norm(st.q).trim();
    const rows = db.companies.filter((c) => (!st.status || c.status === st.status) && (!q || norm([c.name, c.city, c.sector].join(' ')).includes(q)));
    const val = (c) => {
      const s = stats.get(c.id);
      switch (st.sort) {
        case 'status': return STATUSES[c.status] || '';
        case 'sector': return c.sector || '';
        case 'city': return c.city || '';
        case 'open': return s.open;
        case 'openAmt': return s.openAmt;
        case 'won': return s.won;
        default: return c.name || '';
      }
    };
    rows.sort((a, b) => cmp(val(a), val(b)) * st.dir || cmp(a.name, b.name));
    const totalOpen = db.companies.reduce((n, c) => n + stats.get(c.id).openAmt, 0);
    $('[data-part="sub"]', sec).textContent = plural(db.companies.length, 'entreprise', 'entreprises') + ' · ' + money(totalOpen) + ' de pipeline ouvert';
    setHTML($('[data-part="tools"]', sec),
      '<label class="search-field">' + icon('search') + '<input class="input" type="search" data-fk="coSearch" data-filter-co="q" placeholder="Rechercher une entreprise" aria-label="Rechercher une entreprise" value="' + esc(st.q) + '" autocomplete="off"></label>' +
      '<select class="select" data-fk="coStatusF" data-filter-co="status" aria-label="Statut">' + optionList([['', 'Tous les statuts']].concat(Object.keys(STATUSES).map((k) => [k, STATUSES[k]])), st.status) + '</select>' +
      (canEdit() ? '<button class="btn btn-primary" type="button" data-action="new-company">' + icon('plus') + 'Nouvelle entreprise</button>' : ''));
    const list = $('[data-part="list"]', sec);
    if (!rows.length) {
      setHTML(list, db.companies.length ? emptyHTML('Aucun résultat', 'Aucune entreprise ne correspond à la recherche.', '<button class="btn btn-ghost" type="button" data-action="reset-co">Effacer la recherche</button>')
        : emptyHTML('Aucune entreprise', 'Ajoutez vos clients, prospects et partenaires.', canEdit() ? '<button class="btn btn-primary" type="button" data-action="new-company">' + icon('plus') + 'Nouvelle entreprise</button>' : ''));
      return;
    }
    const L = ['Nom', 'Statut', 'Secteur', 'Ville', 'Affaires ouvertes', 'Pipeline ouvert', 'CA gagné'];
    let h = '<div class="table-wrap"><table class="table stack"><thead><tr>' +
      thSort(L[0], 'name', st) + thSort(L[1], 'status', st) + thSort(L[2], 'sector', st) + thSort(L[3], 'city', st) + thSort(L[4], 'open', st, true) + thSort(L[5], 'openAmt', st, true) + thSort(L[6], 'won', st, true) +
      '</tr></thead><tbody>';
    rows.forEach((c) => {
      const s = stats.get(c.id);
      h += '<tr class="row-link" tabindex="0" data-id="' + esc(c.id) + '" data-row="company" data-fk="row-' + esc(c.id) + '">' +
        '<td data-l="' + L[0] + '"><strong>' + esc(c.name || 'Sans nom') + '</strong></td>' +
        '<td data-l="' + L[1] + '"><span class="status" data-status="' + esc(STATUSES[c.status] ? c.status : 'prospect') + '">' + esc(STATUSES[c.status] || 'Prospect') + '</span></td>' +
        '<td data-l="' + L[2] + '">' + esc(c.sector || '—') + '</td>' +
        '<td data-l="' + L[3] + '">' + esc(c.city || '—') + '</td>' +
        '<td data-l="' + L[4] + '" class="num">' + s.open + '</td>' +
        '<td data-l="' + L[5] + '" class="num money">' + esc(money(s.openAmt)) + '</td>' +
        '<td data-l="' + L[6] + '" class="num money">' + esc(money(s.won)) + '</td></tr>';
    });
    h += '</tbody></table></div>';
    setHTML(list, h);
  }

  function renderContacts() {
    const sec = section('contacts');
    if (!sec) return;
    if (!READY()) { sec._frame = null; sec.innerHTML = loadingHTML('Contacts'); return; }
    const db = DB();
    const st = S.contacts;
    ensureFrame(sec, 'contacts',
      '<div class="view-head"><div class="view-titles"><h1 class="view-title">Contacts</h1><p class="view-sub" data-part="sub"></p></div>' +
      '<div class="toolbar" data-part="tools"></div></div><div data-part="list"></div>');
    const lastAct = new Map();
    db.activities.forEach((a) => {
      if (!a.contactId) return;
      const cur = lastAct.get(a.contactId);
      if (!cur || String(a.createdAt || '') > cur) lastAct.set(a.contactId, String(a.createdAt || ''));
    });
    const q = norm(st.q).trim();
    const rows = db.contacts.filter((c) => !q || norm([contactName(c), c.role, c.email, c.phone, companyName(c.companyId, db)].join(' ')).includes(q));
    const val = (c) => {
      switch (st.sort) {
        case 'role': return c.role || '';
        case 'company': return companyName(c.companyId, db);
        case 'email': return c.email || '';
        case 'phone': return c.phone || '';
        case 'last': return lastAct.get(c.id) || '';
        default: return (c.lastName || '') + ' ' + (c.firstName || '');
      }
    };
    rows.sort((a, b) => cmp(val(a), val(b)) * st.dir || cmp(contactName(a), contactName(b)));
    $('[data-part="sub"]', sec).textContent = plural(db.contacts.length, 'contact', 'contacts') + ' dans ' + plural(new Set(db.contacts.map((c) => c.companyId).filter(Boolean)).size, 'entreprise', 'entreprises');
    setHTML($('[data-part="tools"]', sec),
      '<label class="search-field">' + icon('search') + '<input class="input" type="search" data-fk="ctSearch" data-filter-ct="q" placeholder="Rechercher un contact" aria-label="Rechercher un contact" value="' + esc(st.q) + '" autocomplete="off"></label>' +
      (canEdit() ? '<button class="btn btn-primary" type="button" data-action="new-contact">' + icon('plus') + 'Nouveau contact</button>' : ''));
    const list = $('[data-part="list"]', sec);
    if (!rows.length) {
      setHTML(list, db.contacts.length ? emptyHTML('Aucun résultat', 'Aucun contact ne correspond à la recherche.', '<button class="btn btn-ghost" type="button" data-action="reset-ct">Effacer la recherche</button>')
        : emptyHTML('Aucun contact', 'Ajoutez les interlocuteurs de vos clients et prospects.', canEdit() ? '<button class="btn btn-primary" type="button" data-action="new-contact">' + icon('plus') + 'Nouveau contact</button>' : ''));
      return;
    }
    const L = ['Nom', 'Fonction', 'Entreprise', 'E-mail', 'Téléphone', 'Dernière activité'];
    let h = '<div class="table-wrap"><table class="table stack"><thead><tr>' +
      thSort(L[0], 'name', st) + thSort(L[1], 'role', st) + thSort(L[2], 'company', st) + thSort(L[3], 'email', st) + thSort(L[4], 'phone', st) + thSort(L[5], 'last', st) +
      '</tr></thead><tbody>';
    rows.forEach((c) => {
      const la = lastAct.get(c.id);
      h += '<tr class="row-link" tabindex="0" data-id="' + esc(c.id) + '" data-row="contact" data-fk="row-' + esc(c.id) + '">' +
        '<td data-l="' + L[0] + '"><strong>' + esc(contactName(c)) + '</strong></td>' +
        '<td data-l="' + L[1] + '">' + esc(c.role || '—') + '</td>' +
        '<td data-l="' + L[2] + '">' + esc(companyName(c.companyId, db) || '—') + '</td>' +
        '<td data-l="' + L[3] + '">' + esc(c.email || '—') + '</td>' +
        '<td data-l="' + L[4] + '">' + esc(c.phone || '—') + '</td>' +
        '<td data-l="' + L[5] + '">' + (la ? '<time datetime="' + esc(la) + '" title="' + esc(fmtFull(la)) + '">' + esc(relTime(la)) + '</time>' : '<span class="muted">—</span>') + '</td></tr>';
    });
    h += '</tbody></table></div>';
    setHTML(list, h);
  }

  /* =====================================================================
   * 17. VUE ACTIVITÉS
   * ===================================================================== */

  function taskOwner(a, db) {
    const deal = a.dealId && db.dealById.get(a.dealId);
    return db.memberById.get(a.authorId) || (deal && db.memberById.get(deal.ownerId)) || null;
  }

  function renderActivities() {
    const sec = section('activites');
    if (!sec) return;
    if (!READY()) { sec._frame = null; sec.innerHTML = loadingHTML('Activités'); return; }
    const db = DB();
    const p = S.prefs;
    const meOk = p.meId && db.memberById.has(p.meId);
    ensureFrame(sec, 'activities',
      '<div class="view-head"><div class="view-titles"><h1 class="view-title" data-part="title">Activités</h1><p class="view-sub" data-part="sub"></p></div><div class="toolbar" data-part="tools"></div></div>' +
      '<section class="panel"><h2 class="panel-title">À faire</h2><div data-part="add"></div><div class="agenda" data-part="agenda"></div></section>' +
      '<section class="panel"><h2 class="panel-title">Journal</h2><ol class="timeline" data-part="journal"></ol></section>');
    let tasks = db.activities.filter((a) => a.type === 'tache' && !a.done);
    if (p.actMine && meOk) tasks = tasks.filter((a) => { const o = taskOwner(a, db); return o && o.id === p.meId; });
    const groups = [['late', 'En retard'], ['today', "Aujourd'hui"], ['week', '7 prochains jours'], ['later', 'Plus tard'], ['none', 'Sans échéance']].map((g) => ({ key: g[0], title: g[1], items: [] }));
    const gi = (k) => groups.find((g) => g.key === k);
    tasks.forEach((a) => {
      if (!a.dueDate || !parseYMD(a.dueDate)) { gi('none').items.push(a); return; }
      const n = daysFromToday(a.dueDate);
      if (n < 0) gi('late').items.push(a);
      else if (n === 0) gi('today').items.push(a);
      else if (n <= 7) gi('week').items.push(a);
      else gi('later').items.push(a);
    });
    groups.forEach((g) => g.items.sort((a, b) => cmp(a.dueDate || '9999', b.dueDate || '9999') || byCreatedDesc(a, b)));
    const nLate = gi('late').items.length;
    $('[data-part="title"]', sec).textContent = tasks.length ? plural(tasks.length, 'tâche à faire', 'tâches à faire') + (nLate ? ', dont ' + nLate + ' en retard' : '') : 'Activités';
    $('[data-part="sub"]', sec).textContent = (p.actMine && meOk ? 'Mes tâches' : "Toute l'équipe") + " · aujourd'hui " + fmtDate(todayYMD());
    setHTML($('[data-part="tools"]', sec),
      (meOk ? '<button class="chip" type="button" data-act-mine="1" data-fk="actMine" aria-pressed="' + !!p.actMine + '">Mes tâches</button>' : '') +
      '<select class="select" data-fk="actType" data-act-type aria-label="Type d\'activité du journal">' + optionList([['', 'Tous les types']].concat(Object.keys(ACT_TYPES).filter((t) => t !== 'tache').map((t) => [t, ACT_TYPES[t]])), p.actType) + '</select>');
    // Ajout d'une tâche autonome
    const add = $('[data-part="add"]', sec);
    if (canEdit()) {
      if (!$('form[data-form="task-add"]', add)) {
        add.innerHTML = '<form class="composer" data-form="task-add"><textarea class="input autosize" rows="1" data-fk="task-text" data-draft="task" placeholder="Nouvelle tâche…" aria-label="Nouvelle tâche"></textarea>' +
          '<div class="composer-actions"><input class="input" type="date" name="due" data-fk="task-due" aria-label="Échéance"><select class="select" name="deal" data-fk="task-deal" aria-label="Affaire liée"></select><button class="btn btn-primary btn-sm" type="submit">Ajouter la tâche</button></div></form>';
        $('textarea', add).value = S.drafts.task || '';
        autosize($('textarea', add));
      }
      const deals = db.deals.filter((d) => !d.archived && kindOf(d, db) === 'open').sort((a, b) => cmp(a.title, b.title));
      const sel = $('select[name="deal"]', add);
      setOptions(sel, [['', 'Sans affaire liée']].concat(deals.map((d) => [d.id, (d.title || 'Sans titre') + (d.companyId ? ' — ' + companyName(d.companyId, db) : '')])), sel.value || '');
    } else add.innerHTML = '';
    // Agenda
    let h = '';
    groups.forEach((g) => {
      if (!g.items.length) return;
      h += '<section class="agenda-group" data-group="' + g.key + '"><h2 class="agenda-title">' + esc(g.title) + ' <span class="badge">' + g.items.length + '</span></h2><ul class="tasks">';
      g.items.forEach((a) => {
        const deal = a.dealId && db.dealById.get(a.dealId);
        const comp = a.companyId && db.companyById.get(a.companyId);
        const owner = taskOwner(a, db);
        const late = a.dueDate && daysFromToday(a.dueDate) < 0;
        h += '<li class="task" data-type="tache" data-done="' + !!a.done + '" data-id="' + esc(a.id) + '"><input class="task-check" type="checkbox" data-change="task-toggle" data-id="' + esc(a.id) + '" data-fk="tk-' + esc(a.id) + '"' + (a.done ? ' checked' : '') + (canEdit() ? '' : ' disabled') + ' aria-label="Marquer « ' + esc(String(a.text || '').slice(0, 60)) + ' » comme faite">' +
          '<div class="task-body"><div class="task-text">' + esc(a.text || '') + '</div><div class="task-meta">' +
          (deal ? '<a class="task-link" href="#pipeline" data-action="open-deal" data-id="' + esc(deal.id) + '">' + icon('board') + esc(deal.title || 'Affaire') + '</a>'
            : comp ? '<a class="task-link" href="#entreprises" data-action="open-company" data-id="' + esc(comp.id) + '">' + icon('building') + esc(comp.name || 'Entreprise') + '</a>' : '<span class="muted">Tâche libre</span>') +
          (a.dueDate ? '<time class="task-due' + (late ? ' is-overdue' : '') + '" datetime="' + esc(a.dueDate) + '" title="' + esc(fmtDate(a.dueDate)) + '">' + esc(relDay(a.dueDate)) + '</time>' : '') +
          (owner ? avatar(owner, 'sm') : '') + '</div></div></li>';
      });
      h += '</ul></section>';
    });
    if (!h) h = emptyHTML(db.activities.some((a) => a.type === 'tache') ? 'Tout est fait' : 'Aucune tâche', p.actMine && meOk ? 'Aucune tâche ne vous est attribuée.' : 'Ajoutez une tâche ci-dessus ou depuis une fiche affaire.');
    setHTML($('[data-part="agenda"]', sec), h);
    // Journal
    let journal = db.activities.filter((a) => a.type !== 'tache' && (!p.actType || a.type === p.actType));
    if (p.actMine && meOk) journal = journal.filter((a) => a.authorId === p.meId);
    journal = journal.sort(byCreatedDesc).slice(0, 30);
    setHTML($('[data-part="journal"]', sec), timelineHTML(journal, db, { ctx: true, empty: 'Aucune activité enregistrée.' }));
  }

  async function addStandaloneTask(form) {
    const ta = $('textarea', form);
    const text = String(ta.value || '').trim();
    if (!text) { ta.focus(); return; }
    const due = form.elements.due.value;
    const dealId = form.elements.deal.value || null;
    const deal = dealId && DB().dealById.get(dealId);
    S.drafts.task = '';
    ta.value = '';
    autosize(ta);
    form.elements.due.value = '';
    await addActivity({ type: 'tache', text, dueDate: /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : '', dealId: deal ? deal.id : null, companyId: deal ? deal.companyId || null : null, contactId: deal ? deal.contactId || null : null });
    ta.focus();
    toast('Tâche ajoutée', { ms: 2500 });
  }

  /* =====================================================================
   * 18. TABLEAU DE BORD
   * ===================================================================== */

  function barsHTML(rows, max, fmt) {
    if (!rows.length) return '<p class="muted">Aucune donnée pour le moment.</p>';
    max = max || Math.max(1, ...rows.map((r) => r.v));
    return '<div class="bars">' + rows.map((r) => {
      const pct = max > 0 ? Math.max(r.v > 0 ? 1.5 : 0, Math.round(r.v / max * 1000) / 10) : 0;
      return '<div class="bar-row"><span class="bar-label">' + esc(r.label) + '</span><div class="bar-track"><span class="bar-fill" style="width:' + pct + '%;--bar:' + (r.color || 'var(--st-blue)') + '"></span></div><span class="bar-value">' + esc(fmt ? fmt(r) : r.v) + '</span></div>';
    }).join('') + '</div>';
  }

  function renderDashboard() {
    const sec = section('tableau-de-bord');
    if (!sec) return;
    sec._frame = null;
    if (!READY()) { sec.innerHTML = loadingHTML('Tableau de bord'); return; }
    const db = DB();
    if (!db.stages.length) { sec.innerHTML = noPipelineHTML('Tableau de bord'); return; }
    const now = new Date();
    const yearAgo = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
    const t = pipelineTotals(db);
    let wonYear = 0, nWon12 = 0, nLost12 = 0, cycleSum = 0, cycleN = 0;
    db.deals.forEach((d) => {
      const k = kindOf(d, db);
      const wa = parseAny(d.wonAt), la = parseAny(d.lostAt);
      if (k === 'won' && wa) {
        if (wa.getFullYear() === now.getFullYear()) wonYear += d.amount;
        if (wa >= yearAgo) nWon12++;
        const ca = parseAny(d.createdAt);
        if (ca && wa >= ca) { cycleSum += (wa - ca) / 86400000; cycleN++; }
      }
      if (k === 'lost' && la && la >= yearAgo) nLost12++;
    });
    const rate = nWon12 + nLost12 ? nWon12 / (nWon12 + nLost12) : null;
    const cycle = cycleN ? Math.round(cycleSum / cycleN) : null;
    const stat = (label, value, note, isMoney) => '<div class="stat"><span class="stat-label">' + esc(label) + '</span><strong class="stat-value' + (isMoney ? ' money' : '') + '">' + esc(value) + '</strong><span class="stat-note">' + esc(note) + '</span></div>';
    const title = t.nOpen ? money(t.open) + ' en jeu, dont ' + money(t.w) + ' pondérés' : (wonYear ? money(wonYear) + ' gagnés en ' + now.getFullYear() : 'Aucune affaire en cours');
    const sub = [t.nWonMonth ? money(t.wonMonth) + ' gagnés ce mois-ci' : 'Rien de gagné ce mois-ci pour l\'instant', t.nLate ? plural(t.nLate, 'affaire en retard', 'affaires en retard') : null].filter(Boolean).join(' · ');
    let h = '<div class="view-head"><div class="view-titles"><h1 class="view-title">' + esc(title) + '</h1><p class="view-sub">' + esc(sub) + '</p></div></div>';
    h += '<div class="dash"><div class="stats">' +
      stat('Pipeline ouvert', money(t.open), plural(t.nOpen, 'affaire en cours', 'affaires en cours'), true) +
      stat('Pondéré', money(t.w), t.open ? NF_PCT.format(t.w / t.open) + ' du pipeline' : '—', true) +
      stat('Gagné ce mois', money(t.wonMonth), plural(t.nWonMonth, 'affaire', 'affaires') + ' en ' + DF_MONTH_LONG.format(now), true) +
      stat('Gagné cette année', money(wonYear), 'depuis le 1er janvier ' + now.getFullYear(), true) +
      stat('Taux de transformation', rate == null ? '—' : NF_PCT.format(rate), nWon12 + ' gagnée' + (nWon12 > 1 ? 's' : '') + ' · ' + nLost12 + ' perdue' + (nLost12 > 1 ? 's' : '') + ' sur 12 mois') +
      stat('Cycle moyen', cycle == null ? '—' : plural(cycle, 'jour', 'jours'), cycleN ? 'de la création au gain (' + plural(cycleN, 'affaire', 'affaires') + ')' : 'aucune affaire gagnée') +
      stat('Affaires en retard', String(t.nLate), t.nLate ? 'date de clôture dépassée' : 'tout est dans les temps') +
      '</div>';
    // Entonnoir
    const funnel = openStages(db).map((s) => {
      const ds = db.deals.filter((d) => d.stageId === s.id && !d.archived);
      return { label: s.name || 'Sans nom', v: ds.reduce((n, d) => n + d.amount, 0), n: ds.length, color: stageVar(s) };
    });
    h += '<section class="panel"><h2 class="panel-title">Entonnoir des affaires en cours</h2>' + barsHTML(funnel, 0, (r) => money(r.v) + ' · ' + r.n) + '</section>';
    // CA gagné par mois (12 mois)
    const months = [];
    for (let i = 11; i >= 0; i--) months.push({ d: new Date(now.getFullYear(), now.getMonth() - i, 1), v: 0 });
    db.deals.forEach((d) => {
      if (kindOf(d, db) !== 'won') return;
      const wa = parseAny(d.wonAt);
      const m = wa && months.find((x) => sameMonth(wa, x.d));
      if (m) m.v += d.amount;
    });
    const maxM = Math.max(1, ...months.map((m) => m.v));
    const tot12 = months.reduce((n, m) => n + m.v, 0);
    h += '<section class="panel"><h2 class="panel-title">CA gagné sur 12 mois : ' + esc(money(tot12)) + '</h2><div class="cols">' + months.map((m, i) =>
      '<div class="col' + (i === 11 ? ' is-current' : '') + '" title="' + esc(DF_MONTH_LONG.format(m.d) + ' : ' + money(m.v)) + '"><span class="col-val">' + esc(m.v ? moneyShort(m.v) : '') + '</span><div class="col-track"><span class="col-fill" style="height:' + (m.v ? Math.max(2, Math.round(m.v / maxM * 100)) : 0) + '%"></span></div><span class="col-lab">' + esc(DF_MONTH.format(m.d).replace('.', '')) + '</span></div>').join('') + '</div></section>';
    // Répartition par offre (pipeline ouvert) — dans une série, le dernier en orange (charte)
    const byOffer = new Map();
    db.deals.forEach((d) => { if (kindOf(d, db) === 'open' && !d.archived) { const k = d.offer || 'Non précisée'; byOffer.set(k, (byOffer.get(k) || 0) + d.amount); } });
    const offerRows = Array.from(byOffer.entries()).sort((a, b) => b[1] - a[1]).map((e, i, arr) => ({ label: e[0], v: e[1], color: 'var(--st-' + (i === arr.length - 1 && arr.length > 1 ? 'orange' : BAR_COLORS[i % (BAR_COLORS.length - 1)]) + ')' }));
    h += '<section class="panel"><h2 class="panel-title">Pipeline ouvert par offre</h2>' + barsHTML(offerRows, 0, (r) => money(r.v)) + '</section>';
    // Par responsable
    const owners = db.members.map((m) => {
      let pipe = 0, won = 0;
      db.deals.forEach((d) => {
        if (d.ownerId !== m.id) return;
        const k = kindOf(d, db);
        if (k === 'open' && !d.archived) pipe += d.amount;
        const wa = parseAny(d.wonAt);
        if (k === 'won' && wa && wa.getFullYear() === now.getFullYear()) won += d.amount;
      });
      return { m, pipe, won };
    }).filter((x) => x.pipe || x.won).sort((a, b) => (b.pipe + b.won) - (a.pipe + a.won));
    const maxO = Math.max(1, ...owners.map((o) => Math.max(o.pipe, o.won)));
    const ownerRows = [];
    owners.forEach((o) => {
      ownerRows.push({ label: memberShort(o.m) + ' · pipeline', v: o.pipe, color: 'var(--st-blue)' });
      ownerRows.push({ label: memberShort(o.m) + ' · gagné ' + now.getFullYear(), v: o.won, color: 'var(--st-orange)' });
    });
    h += '<section class="panel"><h2 class="panel-title">Par responsable : pipeline et gagné</h2>' + barsHTML(ownerRows, maxO, (r) => money(r.v)) + '</section>';
    // À conclure ce mois
    const closing = db.deals.filter((d) => kindOf(d, db) === 'open' && !d.archived && d.closeDate && sameMonth(parseYMD(d.closeDate), now))
      .sort((a, b) => b.amount - a.amount).slice(0, 6);
    h += '<section class="panel"><h2 class="panel-title">À conclure en ' + esc(DF_MONTH_LONG.format(now)) + '</h2><ul class="mini-list">' +
      (closing.length ? closing.map((d) => '<li class="mini-item" tabindex="0" role="button" data-action="open-deal" data-id="' + esc(d.id) + '"><span>' + esc(d.title || 'Sans titre') + '</span><span class="muted">' + esc([companyName(d.companyId, db), fmtDateShort(d.closeDate), effProb(d, db) + ' %'].filter(Boolean).join(' · ')) + '</span><span class="money">' + esc(money(d.amount)) + '</span></li>').join('') : miniEmpty('Aucune clôture prévue ce mois-ci.')) +
      '</ul></section>';
    // Raisons de perte
    const reasons = new Map();
    db.deals.forEach((d) => { if (kindOf(d, db) === 'lost') { const r = d.lostReason || 'Non précisée'; reasons.set(r, (reasons.get(r) || 0) + 1); } });
    const rRows = Array.from(reasons.entries()).sort((a, b) => b[1] - a[1]).map((e) => ({ label: e[0], v: e[1], color: 'var(--st-red)' }));
    h += '<section class="panel"><h2 class="panel-title">Raisons de perte</h2>' + barsHTML(rRows, 0, (r) => plural(r.v, 'affaire', 'affaires')) + '</section>';
    h += '</div>';
    withFocus(sec, () => { sec.innerHTML = h; });
  }

  /* =====================================================================
   * 19. RÉGLAGES
   * ===================================================================== */

  function hex6(c) { const s = safeColor(c); return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : '#3172e1'; }

  function renderSettings() {
    const sec = section('reglages');
    if (!sec) return;
    if (!READY()) { sec._frame = null; sec.innerHTML = loadingHTML('Réglages'); return; }
    const db = DB();
    const edit = canEdit();
    const dis = edit ? '' : ' disabled';
    const st = status();
    ensureFrame(sec, 'settings-v2',
      '<div class="view-head"><div class="view-titles"><h1 class="view-title">Réglages</h1><p class="view-sub">Fond, équipe, étiquettes, étapes du pipeline et données</p></div></div>' +
      '<div class="settings"><section class="panel panel-wide" data-part="bg"></section><section class="panel" data-part="team"></section><section class="panel" data-part="labels"></section><section class="panel panel-wide" data-part="stages"></section><section class="panel panel-wide" data-part="data"></section></div>');
    setHTML($('[data-part="bg"]', sec), bgPickerHTML());
    // Équipe
    let h = '<h2 class="panel-title">Équipe commerciale</h2><p class="muted">« Je suis » est mémorisé dans ce navigateur et active les filtres « Mes affaires » et « Mes tâches ».</p><ul class="edit-list">';
    h += db.members.map((m) => {
      const id = esc(m.id);
      const me = S.prefs.meId === m.id;
      return '<li class="edit-row" data-id="' + id + '"><input class="swatch-input" type="color" value="' + esc(hex6(m.color)) + '" aria-label="Couleur de ' + esc(m.name) + '" data-edit="members:color" data-id="' + id + '" data-fk="mc-' + id + '"' + dis + '>' +
        '<input class="input" value="' + esc(m.name || '') + '" aria-label="Nom" placeholder="Nom" data-edit="members:name" data-id="' + id + '" data-fk="mn-' + id + '"' + dis + '>' +
        '<input class="input input-xs" value="' + esc(m.initials || '') + '" aria-label="Initiales" placeholder="AB" maxlength="3" data-edit="members:initials" data-id="' + id + '" data-fk="mi-' + id + '"' + dis + '>' +
        '<button class="chip" type="button" aria-pressed="' + me + '" data-action="set-me" data-id="' + id + '" data-fk="me-' + id + '">' + (me ? 'C\'est moi' : 'Je suis') + '</button>' +
        '<div class="row-actions">' + (edit ? '<button class="icon-btn" type="button" data-action="member-del" data-id="' + id + '" aria-label="Retirer ' + esc(m.name || '') + '">' + icon('trash') + '</button>' : '') + '</div></li>';
    }).join('');
    h += '</ul>' + (edit ? '<button class="btn btn-sm btn-ghost" type="button" data-action="member-add">' + icon('plus') + 'Ajouter un membre</button>' : '');
    setHTML($('[data-part="team"]', sec), h);
    // Étiquettes
    h = '<h2 class="panel-title">Étiquettes</h2><ul class="edit-list">';
    h += db.labels.map((l) => {
      const id = esc(l.id);
      return '<li class="edit-row" data-id="' + id + '"><input class="swatch-input" type="color" value="' + esc(hex6(l.color)) + '" aria-label="Couleur de l\'étiquette" data-edit="labels:color" data-id="' + id + '" data-fk="lc-' + id + '"' + dis + '>' +
        '<input class="input" value="' + esc(l.name || '') + '" aria-label="Nom de l\'étiquette" data-edit="labels:name" data-id="' + id + '" data-fk="ln-' + id + '"' + dis + '>' +
        '<span class="label" style="--label:' + esc(safeColor(l.color)) + '">' + esc(l.name || 'Aperçu') + '</span>' +
        '<div class="row-actions">' + (edit ? '<button class="icon-btn" type="button" data-action="label-del" data-id="' + id + '" aria-label="Supprimer l\'étiquette ' + esc(l.name || '') + '">' + icon('trash') + '</button>' : '') + '</div></li>';
    }).join('');
    h += '</ul>' + (edit ? '<button class="btn btn-sm btn-ghost" type="button" data-action="label-add">' + icon('plus') + 'Ajouter une étiquette</button>' : '');
    setHTML($('[data-part="labels"]', sec), h);
    // Étapes
    h = '<h2 class="panel-title">Étapes du pipeline</h2>';
    if (!db.stages.length) h += '<p class="muted">Le pipeline n\'est pas encore créé.</p>' + (edit ? '<button class="btn btn-primary btn-sm" type="button" data-action="create-pipeline">Créer le pipeline Kirving</button>' : '');
    else {
      h += '<ul class="edit-list">' + db.stages.map((s, i) => {
        const id = esc(s.id);
        const n = db.deals.filter((d) => d.stageId === s.id).length;
        return '<li class="edit-row" data-id="' + id + '" style="--stage:' + stageVar(s) + '"><span class="column-dot"></span>' +
          '<input class="input" value="' + esc(s.name || '') + '" aria-label="Nom de l\'étape" data-edit="stages:name" data-id="' + id + '" data-fk="sn-' + id + '"' + dis + '>' +
          '<select class="select" aria-label="Couleur" data-edit="stages:color" data-id="' + id + '" data-fk="sc-' + id + '"' + dis + '>' + optionList(STAGE_COLORS.map((c) => [c, COLOR_NAMES[c]]), s.color || 'slate') + '</select>' +
          '<select class="select" aria-label="Type" data-edit="stages:kind" data-id="' + id + '" data-fk="sk-' + id + '"' + dis + '>' + optionList(Object.keys(KINDS).map((k) => [k, KINDS[k]]), s.kind || 'open') + '</select>' +
          '<input class="input input-xs" type="number" min="0" max="100" step="5" value="' + esc(num(s.probability)) + '" aria-label="Probabilité (%)" title="Probabilité (%)" data-edit="stages:probability" data-id="' + id + '" data-fk="sp-' + id + '"' + dis + '>' +
          '<input class="input input-xs" type="number" min="0" step="1" value="' + esc(s.wipLimit == null ? '' : s.wipLimit) + '" placeholder="WIP" aria-label="Limite WIP" title="Limite WIP (vide = aucune)" data-edit="stages:wipLimit" data-id="' + id + '" data-fk="sw-' + id + '"' + dis + '>' +
          '<span class="muted">' + plural(n, 'affaire', 'affaires') + '</span>' +
          '<div class="row-actions">' + (edit ?
          '<button class="icon-btn" type="button" data-action="stage-up" data-id="' + id + '" data-fk="su-' + id + '" aria-label="Monter ' + esc(s.name || '') + '"' + (i === 0 ? ' disabled' : '') + '>' + icon('arrow-up') + '</button>' +
          '<button class="icon-btn" type="button" data-action="stage-down" data-id="' + id + '" data-fk="sd-' + id + '" aria-label="Descendre ' + esc(s.name || '') + '"' + (i === db.stages.length - 1 ? ' disabled' : '') + '>' + icon('arrow-down') + '</button>' +
          '<button class="icon-btn" type="button" data-action="stage-del" data-id="' + id + '" aria-label="Supprimer ' + esc(s.name || '') + '">' + icon('trash') + '</button>' : '') + '</div></li>';
      }).join('') + '</ul>' + (edit ? '<button class="btn btn-sm btn-ghost" type="button" data-action="stage-add">' + icon('plus') + 'Ajouter une étape</button>' : '');
    }
    setHTML($('[data-part="stages"]', sec), h);
    // Données
    if (S.downloader === undefined) resolveDownloader();
    const canDl = !!S.downloader;
    const modeTxt = st.mode === 'db' ? 'partagé avec l\'équipe (base de l\'artefact)' : (st.persistent === false ? 'mémoire seule (perdu à la fermeture)' : 'ce navigateur uniquement (localStorage)');
    const counts = ['deals', 'companies', 'contacts', 'activities'].map((c) => db[c].length);
    h = '<h2 class="panel-title">Données</h2>' +
      '<p>Stockage : <strong>' + esc(modeTxt) + '</strong>' + (st.readOnly ? ' · lecture seule' : '') + '</p>' +
      '<p class="muted">' + esc(plural(counts[0], 'affaire', 'affaires') + ' · ' + plural(counts[1], 'entreprise', 'entreprises') + ' · ' + plural(counts[2], 'contact', 'contacts') + ' · ' + plural(counts[3], 'activité', 'activités')) + '</p>' +
      '<div class="data-actions">' +
      '<button class="btn btn-ghost" type="button" data-action="export-json-copy">' + icon('copy') + 'Copier le JSON</button>' +
      (canDl ? '<button class="btn btn-ghost" type="button" data-action="export-json-dl">' + icon('download') + 'Télécharger le JSON</button>' : '') +
      (canDl ? '<button class="btn btn-ghost" type="button" data-action="export-csv-dl">' + icon('download') + 'Affaires en CSV</button>' : '') +
      '<button class="btn btn-ghost" type="button" data-action="export-csv-copy">' + icon('copy') + 'Copier le CSV</button>' +
      '</div>' +
      (edit ? '<div class="data-actions"><label class="btn btn-ghost" for="importFile" tabindex="0" data-action="import-pick">' + icon('upload') + 'Importer un JSON…</label><input id="importFile" type="file" accept="application/json,.json" data-change="import-file" hidden></div>' : '') +
      (db.hasSample && edit ? '<p class="sample-note">Données d\'exemple — <button class="link-btn" type="button" data-action="clear-sample">Supprimer</button></p>' : '');
    setHTML($('[data-part="data"]', sec), h);
  }

  async function addMember() {
    const v = await formDialog({ title: 'Nouveau membre', fields: [{ name: 'name', label: 'Nom', required: true, placeholder: 'Prénom Nom' }], submit: 'Ajouter' });
    if (!v) return;
    const palette = ['#3172E1', '#F46617', '#0F9D58', '#0E9AA7', '#232931', '#7C3AED', '#D93025'];
    await put('members', { id: uid(), name: v.name, initials: initials(v.name), color: palette[DB().members.length % palette.length] });
  }
  async function addLabel() {
    const v = await formDialog({ title: 'Nouvelle étiquette', fields: [{ name: 'name', label: 'Nom', required: true }, { name: 'color', label: 'Couleur', type: 'select', value: '#3172E1', options: [['#3172E1', 'Bleu'], ['#F46617', 'Orange'], ['#0F9D58', 'Vert'], ['#232931', 'Encre'], ['#D93025', 'Rouge'], ['#0E9AA7', 'Sarcelle'], ['#64748B', 'Ardoise']] }], submit: 'Ajouter' });
    if (!v) return;
    await put('labels', { id: uid(), name: v.name, color: v.color || '#3172E1' });
  }
  async function deleteMember(id) {
    const db = DB();
    const m = db.memberById.get(id);
    if (!m) return;
    const deals = db.deals.filter((d) => d.ownerId === id);
    const ok = await confirmDialog({ title: 'Retirer ' + (m.name || 'ce membre') + ' ?', text: deals.length ? plural(deals.length, 'affaire sera', 'affaires seront') + ' sans responsable.' : 'Ce membre sera retiré de l\'équipe.', confirm: 'Retirer', danger: true });
    if (!ok) return;
    const snap = clone(m);
    await writeMany(async () => { await Promise.all([removeRaw('members', id)].concat(deals.map((d) => patchRaw('deals', d.id, { ownerId: null })))); });
    if (S.prefs.meId === id) { S.prefs.meId = null; savePrefs(); }
    pushUndo('Membre retiré', async () => { await writeMany(async () => { await Promise.all([putRaw('members', snap)].concat(deals.map((d) => patchRaw('deals', d.id, { ownerId: id })))); }); });
  }
  async function deleteLabel(id) {
    const db = DB();
    const l = db.labelById.get(id);
    if (!l) return;
    const deals = db.deals.filter((d) => (d.labels || []).includes(id));
    const ok = await confirmDialog({ title: 'Supprimer l\'étiquette ?', text: '« ' + (l.name || '') + ' »' + (deals.length ? ' sera retirée de ' + plural(deals.length, 'affaire', 'affaires') + '.' : ' sera supprimée.'), confirm: 'Supprimer', danger: true });
    if (!ok) return;
    const snap = clone(l);
    await writeMany(async () => { await Promise.all([removeRaw('labels', id)].concat(deals.map((d) => patchRaw('deals', d.id, { labels: d.labels.filter((x) => x !== id) })))); });
    pushUndo('Étiquette supprimée', async () => { await writeMany(async () => { await Promise.all([putRaw('labels', snap)].concat(deals.map((d) => { const cur = DB().dealById.get(d.id); return cur ? patchRaw('deals', d.id, { labels: (cur.labels || []).concat([id]) }) : null; }).filter(Boolean))); }); });
  }

  /* =====================================================================
   * 20. EXPORT / IMPORT
   * ===================================================================== */

  let dlPending = false;
  function resolveDownloader() {
    if (dlPending || S.downloader !== undefined) return;
    dlPending = true;
    const done = () => { dlPending = false; if (S.view === 'reglages') renderSettings(); };
    if (window.claude && typeof window.claude.use === 'function') {
      Promise.resolve().then(() => window.claude.use('downloads'))
        .then((dl) => { S.downloader = dl && typeof dl.save === 'function' ? { kind: 'cap', dl } : null; })
        .catch(() => { S.downloader = null; })
        .then(done);
    } else {
      const a = document.createElement('a');
      S.downloader = (typeof Blob !== 'undefined' && window.URL && URL.createObjectURL && 'download' in a) ? { kind: 'blob' } : null;
      dlPending = false;
    }
  }
  async function saveFile(filename, data, mime) {
    const d = S.downloader;
    if (!d) { toast('Téléchargement indisponible ici : utilisez « Copier ».', { error: true }); return; }
    try {
      if (d.kind === 'cap') {
        await d.dl.save({ filename, data });
      } else {
        const blob = new Blob([data], { type: mime || 'application/octet-stream' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.rel = 'noopener';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      }
      toast('Fichier « ' + filename + ' » enregistré', { ms: 3000 });
    } catch (e) {
      toast('Le téléchargement a échoué.', { error: true });
    }
  }
  function exportName(ext) { return 'kirving-crm-' + todayYMD() + '.' + ext; }
  function exportJSONText() { return JSON.stringify(Store.exportJSON(), null, 2); }

  function csvCell(v) {
    const s = v == null ? '' : String(v);
    return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function dealsCSV() {
    const db = DB();
    const head = ['Titre', 'Étape', 'Type', 'Montant HT', 'Probabilité', 'Pondéré', 'Clôture prévue', 'Entreprise', 'Contact', 'Responsable', 'Offre', 'Source', 'Priorité', 'Étiquettes', 'Archivée', 'Créée le', 'Gagnée le', 'Perdue le', 'Raison de perte'];
    const fmtNum = (n) => String(Math.round(num(n) * 100) / 100).replace('.', ',');
    const rows = db.deals.slice().sort((a, b) => cmp(a.title, b.title)).map((d) => {
      const st = stageOf(d, db);
      return [d.title, st ? st.name : '', KINDS[kindOf(d, db)], fmtNum(d.amount), effProb(d, db), fmtNum(weighted(d, db)), d.closeDate || '',
        companyName(d.companyId, db), contactName(db.contactById.get(d.contactId)), (db.memberById.get(d.ownerId) || {}).name || '', d.offer || '', d.source || '',
        PRIOS[d.priority] || '', (d.labels || []).map((id) => (db.labelById.get(id) || {}).name).filter(Boolean).join(', '), d.archived ? 'oui' : 'non',
        d.createdAt ? ymd(new Date(d.createdAt)) : '', d.wonAt ? ymd(new Date(d.wonAt)) : '', d.lostAt ? ymd(new Date(d.lostAt)) : '', d.lostReason || ''];
    });
    return '\ufeff' + [head].concat(rows).map((r) => r.map(csvCell).join(';')).join('\r\n') + '\r\n';
  }

  async function importFile(input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file || !canEdit()) return;
    let obj;
    try { obj = JSON.parse(await file.text()); } catch (e) { toast('Fichier JSON illisible.', { error: true }); return; }
    if (!obj || typeof obj !== 'object') { toast('Le fichier doit contenir un objet JSON.', { error: true }); return; }
    const parts = COLLS.filter((c) => Array.isArray(obj[c])).map((c) => obj[c].length + ' ' + ({ stages: 'étapes', deals: 'affaires', companies: 'entreprises', contacts: 'contacts', activities: 'activités', labels: 'étiquettes', members: 'membres' })[c]);
    const v = await formDialog({
      title: 'Importer des données',
      text: '« ' + file.name + ' » : ' + (parts.join(', ') || 'aucune collection reconnue') + '. « Remplacer » efface d\'abord toutes les données actuelles.',
      fields: [{ name: 'mode', label: 'Mode d\'import', type: 'seg', value: 'merge', options: [['merge', 'Fusionner'], ['replace', 'Remplacer']] }],
      submit: 'Importer', danger: false
    });
    if (!v) return;
    const replace = v.mode === 'replace';
    if (replace) {
      const ok = await confirmDialog({ title: 'Remplacer toutes les données ?', text: 'Toutes les affaires, entreprises, contacts et réglages actuels seront remplacés par le contenu du fichier. Cette action ne peut pas être annulée.', confirm: 'Remplacer', danger: true });
      if (!ok) return;
      closeDealModal();
      layers.filter((l) => l.kind === 'drawer').forEach((l) => closeLayer(l));
    }
    try {
      const stats = await Store.importJSON(obj, { replace });
      touch();
      toast('Import terminé' + (stats && typeof stats.written === 'number' ? ' : ' + plural(stats.written, 'élément écrit', 'éléments écrits') + (stats.removed ? ', ' + plural(stats.removed, 'supprimé', 'supprimés') : '') : '') + '.');
      renderAllSoon();
    } catch (e) { onWriteError(e); }
  }

  /* =====================================================================
   * 21. GLISSER-DÉPOSER (Pointer Events)
   * ===================================================================== */

  let pending = null; // geste en attente (avant seuil)

  function onCardPointerDown(ev, card) {
    if (!canEdit() || S.drag || pending) return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    if (ev.target.closest('button, a, input, select, textarea')) return;
    const st = { card, id: card.getAttribute('data-deal-id'), pid: ev.pointerId, x0: ev.clientX, y0: ev.clientY, x: ev.clientX, y: ev.clientY, touch: ev.pointerType === 'touch', started: false, timer: 0, raf: 0, ended: false };
    pending = st;
    try { card.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
    st.onMove = (e) => onDragMove(e, st);
    st.onUp = (e) => onDragUp(e, st);
    st.onCancel = (e) => onDragCancel(e, st);
    card.addEventListener('pointermove', st.onMove);
    card.addEventListener('pointerup', st.onUp);
    card.addEventListener('pointercancel', st.onCancel);
    card.addEventListener('lostpointercapture', st.onCancel);
    if (st.touch) st.timer = setTimeout(() => { if (pending === st && !st.started) beginDrag(st); }, 200);
  }
  function detach(st) {
    clearTimeout(st.timer);
    cancelAnimationFrame(st.raf);
    st.card.removeEventListener('pointermove', st.onMove);
    st.card.removeEventListener('pointerup', st.onUp);
    st.card.removeEventListener('pointercancel', st.onCancel);
    st.card.removeEventListener('lostpointercapture', st.onCancel);
    try { if (st.card.hasPointerCapture && st.card.hasPointerCapture(st.pid)) st.card.releasePointerCapture(st.pid); } catch (e) { /* ignore */ }
    if (pending === st) pending = null;
  }
  function onDragMove(ev, st) {
    if (ev.pointerId !== st.pid) return;
    st.x = ev.clientX; st.y = ev.clientY;
    if (!st.started) {
      const dist = Math.hypot(st.x - st.x0, st.y - st.y0);
      if (st.touch) { if (dist > 8) detach(st); return; } // défilement : on abandonne
      if (dist > 4) beginDrag(st);
      return;
    }
    ev.preventDefault();
    updateDrag(st);
  }
  function onDragUp(ev, st) {
    if (ev.pointerId !== st.pid) return;
    if (st.started) endDrag(st, true);
    else detach(st);
  }
  function onDragCancel(ev, st) {
    if (st.ended) return;
    if (st.started) endDrag(st, false);
    else detach(st);
  }

  function beginDrag(st) {
    const card = st.card;
    if (!document.contains(card)) { detach(st); return; }
    st.started = true;
    S.drag = st;
    closePopover();
    const r = card.getBoundingClientRect();
    st.offX = st.x0 - r.left; st.offY = st.y0 - r.top;
    const g = card.cloneNode(true);
    g.classList.add('drag-ghost');
    g.classList.remove('is-flash', 'is-dragging');
    g.removeAttribute('tabindex'); g.removeAttribute('data-fk'); g.removeAttribute('id');
    g.setAttribute('aria-hidden', 'true');
    g.style.position = 'fixed';
    g.style.width = r.width + 'px';
    g.style.left = (st.x - st.offX) + 'px';
    g.style.top = (st.y - st.offY) + 'px';
    g.style.pointerEvents = 'none';
    g.style.margin = '0';
    document.body.appendChild(g);
    st.ghost = g;
    st.ph = document.createElement('div');
    st.ph.className = 'card-placeholder';
    st.ph.style.height = r.height + 'px';
    st.ph.setAttribute('aria-hidden', 'true');
    card.classList.add('is-dragging');
    document.body.classList.add('is-dragging');
    const col = card.closest('.column');
    st.fromStage = col ? col.getAttribute('data-stage-id') : null;
    st.target = null;
    if (navigator.vibrate && st.touch) { try { navigator.vibrate(10); } catch (e) { /* ignore */ } }
    updateDrag(st);
    const loop = () => { if (S.drag !== st) return; autoScroll(st); st.raf = requestAnimationFrame(loop); };
    st.raf = requestAnimationFrame(loop);
  }

  function columnAt(x, y) {
    const el = document.elementFromPoint(x, y);
    let col = el && el.closest ? el.closest('#board .column') : null;
    if (col) return col;
    const board = $('#board');
    if (!board) return null;
    const br = board.getBoundingClientRect();
    if (y < br.top - 40 || y > br.bottom + 40) return null;
    for (const c of $$('.column', board)) {
      const r = c.getBoundingClientRect();
      if (x >= r.left && x <= r.right) return c;
    }
    return null;
  }
  function cardSiblings(body, st) { return $$('.card', body).filter((c) => c !== st.card); }

  function updateDrag(st) {
    st.ghost.style.left = (st.x - st.offX) + 'px';
    st.ghost.style.top = (st.y - st.offY) + 'px';
    const col = columnAt(st.x, st.y);
    if (!col) return;
    if (st.col !== col) {
      if (st.col) st.col.classList.remove('is-drop-target');
      col.classList.add('is-drop-target');
      st.col = col;
    }
    const body = $('.column-body', col);
    if (!body) return;
    const cards = cardSiblings(body, st);
    let before = null;
    for (const c of cards) {
      const r = c.getBoundingClientRect();
      if (st.y < r.top + r.height / 2) { before = c; break; }
    }
    const stageId = col.getAttribute('data-stage-id');
    // Position d'origine ? (même colonne, même voisin suivant)
    let origNext = st.card.nextElementSibling;
    while (origNext && !origNext.classList.contains('card')) origNext = origNext.nextElementSibling;
    if (stageId === st.fromStage && before === (origNext || null)) {
      if (st.ph.parentNode) st.ph.remove();
      st.target = null;
      return;
    }
    const anchor = before || $('.column-empty', body) || null;
    if (st.ph.parentNode !== body || st.ph.nextSibling !== anchor) body.insertBefore(st.ph, anchor);
    const idx = before ? cards.indexOf(before) : cards.length;
    st.target = { stageId, beforeId: before ? before.getAttribute('data-deal-id') : null, afterId: idx > 0 ? cards[idx - 1].getAttribute('data-deal-id') : null };
  }

  function autoScroll(st) {
    let moved = false;
    const board = $('#board');
    if (board) {
      const br = board.getBoundingClientRect();
      const edge = Math.min(80, br.width / 5);
      let dx = 0;
      if (st.x < br.left + edge) dx = -Math.ceil((br.left + edge - st.x) / 3);
      else if (st.x > br.right - edge) dx = Math.ceil((st.x - (br.right - edge)) / 3);
      dx = clamp(dx, -28, 28);
      if (dx) { const b = board.scrollLeft; board.scrollLeft += dx; if (board.scrollLeft !== b) moved = true; }
    }
    const body = st.col && $('.column-body', st.col);
    if (body) {
      const r = body.getBoundingClientRect();
      const edge = Math.min(60, r.height / 4);
      let dy = 0;
      if (st.y < r.top + edge) dy = -Math.ceil((r.top + edge - st.y) / 3);
      else if (st.y > r.bottom - edge) dy = Math.ceil((st.y - (r.bottom - edge)) / 3);
      dy = clamp(dy, -24, 24);
      if (dy) { const b = body.scrollTop; body.scrollTop += dy; if (body.scrollTop !== b) moved = true; }
    }
    if (moved) updateDrag(st);
  }

  function endDrag(st, commit) {
    if (st.ended) return;
    st.ended = true;
    detach(st);
    if (st.ghost) st.ghost.remove();
    if (st.ph && st.ph.parentNode) st.ph.remove();
    if (st.col) st.col.classList.remove('is-drop-target');
    st.card.classList.remove('is-dragging');
    document.body.classList.remove('is-dragging');
    S.drag = null;
    S.suppressClick = true;
    setTimeout(() => { S.suppressClick = false; }, 60);
    const t = st.target;
    if (S.renderPending) { S.renderPending = false; renderAllSoon(); }
    if (commit && t) {
      moveDeal(st.id, t.stageId, { beforeId: t.beforeId, afterId: t.afterId }).then((ok) => { if (!ok) renderAllSoon(); });
    }
  }
  function cancelDrag() { if (S.drag) endDrag(S.drag, false); }

  /* ---------- Clavier sur les cartes ---------- */
  function keyMoveCard(card, key) {
    const id = card.getAttribute('data-deal-id');
    const db = DB();
    const deal = db.dealById.get(id);
    if (!deal || !canEdit()) return;
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const i = db.stages.findIndex((s) => s.id === deal.stageId);
      const to = db.stages[i + (key === 'ArrowLeft' ? -1 : 1)];
      if (!to) return;
      S.focusDealAfterRender = id;
      moveDeal(id, to.id, { index: 'end' });
      return;
    }
    const cards = $$('.card', card.closest('.column-body'));
    const i = cards.indexOf(card);
    const gid = (c) => (c ? c.getAttribute('data-deal-id') : null);
    let opts = null;
    if (key === 'ArrowUp' && i > 0) opts = { beforeId: gid(cards[i - 1]), afterId: gid(cards[i - 2]) };
    if (key === 'ArrowDown' && i < cards.length - 1) opts = { afterId: gid(cards[i + 1]), beforeId: gid(cards[i + 2]) };
    if (!opts) return;
    if (!opts.afterId) delete opts.afterId;
    if (!opts.beforeId) delete opts.beforeId;
    S.focusDealAfterRender = id;
    moveDeal(id, deal.stageId, opts);
  }

  /* =====================================================================
   * 22. ÉDITION DES CHAMPS (data-edit="coll:champ" + data-id)
   * ===================================================================== */

  const liveTimers = new Map();
  function scheduleLive(el) {
    const k = el.getAttribute('data-edit') + '|' + el.getAttribute('data-id');
    clearTimeout(liveTimers.get(k));
    liveTimers.set(k, setTimeout(() => { liveTimers.delete(k); commitField(el); }, 600));
  }
  function flushLive() {
    liveTimers.forEach((t) => clearTimeout(t));
    liveTimers.clear();
    $$('[data-live]', $('#layer')).forEach((el) => commitField(el));
  }

  async function commitField(el) {
    if (!canEdit() || !el.isConnected) return;
    const spec = el.getAttribute('data-edit');
    if (!spec) return;
    const [coll, field] = spec.split(':');
    const id = el.getAttribute('data-id');
    const k = spec + '|' + id;
    clearTimeout(liveTimers.get(k)); liveTimers.delete(k);
    const doc = Store.get(coll, id);
    if (!doc) return;
    let v = el.type === 'checkbox' ? el.checked : el.value;
    const extra = {};
    const revert = () => { el.value = doc[field] == null ? '' : doc[field]; };
    if (coll === 'deals') {
      switch (field) {
        case 'title': v = String(v).replace(/\s*\n\s*/g, ' ').trim(); if (!v) { revert(); return; } break;
        case 'amount': v = Math.max(0, Math.round(num(v, 0) * 100) / 100); break;
        case 'probability': v = String(v).trim() === '' ? null : clamp(Math.round(num(v, 0)), 0, 100); break;
        case 'stageId': {
          if (v === doc.stageId) return;
          const ok = await moveDeal(id, v, { index: 'end' });
          if (!ok) { const cur = Store.get('deals', id); if (cur && el.isConnected) el.value = cur.stageId; }
          else flashSaved();
          return;
        }
        case 'companyId':
          if (v === '__new') { el.value = doc.companyId || ''; S.newDealInline = 'company'; refreshDeal(); focusSoon('[data-fk="m-newco"]'); return; }
          v = v || null;
          if (doc.contactId) { const c = Store.get('contacts', doc.contactId); if (c && c.companyId && c.companyId !== v) extra.contactId = null; }
          break;
        case 'contactId': {
          if (v === '__new') { el.value = doc.contactId || ''; S.newDealInline = 'contact'; refreshDeal(); focusSoon('[data-fk="m-newct"]'); return; }
          v = v || null;
          const c = v && Store.get('contacts', v);
          if (c && c.companyId && !doc.companyId) extra.companyId = c.companyId;
          break;
        }
        case 'ownerId': v = v || null; break;
        case 'closeDate': v = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : ''; break;
        default: break;
      }
    } else if (coll === 'stages') {
      if (field === 'name') { v = String(v).trim(); if (!v) { revert(); return; } }
      if (field === 'probability') v = clamp(Math.round(num(v, 0)), 0, 100);
      if (field === 'wipLimit') v = String(v).trim() === '' || num(v, 0) <= 0 ? null : Math.round(num(v));
      if (doc[field] === v) return;
      await updateStage(id, { [field]: v });
      return;
    } else if (coll === 'members') {
      if (field === 'name') { v = String(v).trim(); if (!v) { revert(); return; } if (!doc.initials) extra.initials = initials(v); }
      if (field === 'initials') { v = String(v).trim().toUpperCase().slice(0, 3); el.value = v; }
    } else if (coll === 'labels') {
      if (field === 'name') { v = String(v).trim(); if (!v) { revert(); return; } }
    } else if (coll === 'companies') {
      if (field === 'name') { v = String(v).trim(); if (!v) { revert(); return; } }
      if (field === 'website') v = String(v).trim();
    } else if (coll === 'contacts') {
      if (field === 'companyId') v = v || null;
      if (typeof v === 'string' && field !== 'notes') v = v.trim();
    }
    const cur = doc[field] == null ? (field === 'probability' ? null : '') : doc[field];
    if (cur === v && !Object.keys(extra).length) return;
    await patch(coll, id, Object.assign({ [field]: v }, extra));
    flashSaved();
  }
  function refreshDeal() { const e = dealEntry(); if (e) fillDeal(e, false); }
  function focusSoon(sel) { requestAnimationFrame(() => { const el = $(sel); if (el) el.focus(); }); }

  /* =====================================================================
   * 23. GESTIONNAIRES D'ÉVÉNEMENTS (délégation sur #main, #layer, document)
   * ===================================================================== */

  const savePrefsSoon = debounce(savePrefs, 300);
  const renderBoardSoon = debounce(() => { if (S.view === 'pipeline') { const db = DB(); renderBoard(db); updatePipeSub(db); } }, 90);
  function updatePipeSub(db) {
    const sub = $('#pipeHead .view-sub');
    if (!sub) return;
    const f = S.prefs.filters;
    const t = pipelineTotals(db);
    const parts = [plural(t.nOpen, 'affaire en cours', 'affaires en cours')];
    if (t.nLate) parts.push(plural(t.nLate, 'en retard', 'en retard'));
    if (filtersActive()) parts.push(plural(Array.from(visibleDealsByStage(db).values()).reduce((n, a) => n + a.length, 0), 'affaire affichée', 'affaires affichées') + (f.archived ? ' (archivées)' : ''));
    sub.textContent = parts.join(' · ');
  }

  async function newDealGlobal() {
    if (!canEdit()) return;
    if (!DB().stages.length) { go('pipeline'); toast('Créez d\'abord le pipeline.'); return; }
    await createDeal({ atTop: true }, true);
  }

  function openQuickAdd(stageId) {
    const prev = S.drafts.quickAddOpen;
    S.drafts.quickAddOpen = stageId;
    const set = new Set([stageId]);
    if (prev && prev !== stageId) set.add(prev);
    renderBoard(DB(), set);
    const ta = $('[data-fk="qa-' + cssEsc(stageId) + '"]');
    if (ta) { ta.focus(); ta.scrollIntoView({ block: 'nearest' }); }
  }
  function closeQuickAdd() {
    const prev = S.drafts.quickAddOpen;
    if (!prev) return;
    S.drafts.quickAddOpen = null;
    renderBoard(DB(), new Set([prev]));
    const b = $('.column[data-stage-id="' + cssEsc(prev) + '"] .add-card');
    if (b) b.focus();
  }

  async function handleAction(act, el, ev) {
    const id = el.getAttribute('data-id');
    const deal = S.openDealId ? DB().dealById.get(S.openDealId) : null;
    switch (act) {
      case 'create-pipeline': if (READY()) await createPipeline(); break;
      case 'load-sample': if (READY()) await loadSample(); break;
      case 'clear-sample': await clearSample(); break;
      case 'reset-filters': S.prefs.filters = Object.assign({}, DEFAULT_FILTERS); savePrefs(); renderPipeline({ all: true, colls: new Set(), dealIds: new Set() }); break;
      case 'column-menu': if (popover && popover.anchor === el) closePopover(); else openColumnMenu(el, id); break;
      case 'quick-add-open': openQuickAdd(id); break;
      case 'quick-add-close': closeQuickAdd(); break;
      case 'add-column-open': S.drafts.addColumnOpen = true; renderBoard(DB()); focusSoon('[data-fk="add-col"]'); break;
      case 'add-column-close': S.drafts.addColumnOpen = false; renderBoard(DB()); break;
      case 'composer-type': {
        const key = el.getAttribute('data-key');
        composerDraft(key).type = el.getAttribute('data-type');
        const host = el.closest('.composer');
        renderComposer(host, key);
        const ta = $('textarea', host); if (ta) ta.focus();
        break;
      }
      case 'composer-add': await submitComposer(el.getAttribute('data-key')); break;
      case 'open-deal': if (ev) ev.preventDefault(); openDeal(id, { returnFocus: el }); break;
      case 'open-company': if (ev) ev.preventDefault(); openDrawer('company', id, { returnFocus: el }); break;
      case 'open-contact': if (ev) ev.preventDefault(); openDrawer('contact', id, { returnFocus: el }); break;
      case 'act-del': await deleteActivity(id); break;
      case 'deal-label': {
        if (!deal || !canEdit()) break;
        const on = (deal.labels || []).includes(id);
        await patch('deals', deal.id, { labels: on ? deal.labels.filter((x) => x !== id) : (deal.labels || []).concat([id]) });
        flashSaved();
        break;
      }
      case 'deal-won': case 'deal-lost': {
        if (!deal) break;
        const st = firstStageOfKind(act === 'deal-won' ? 'won' : 'lost');
        if (!st) { toast('Aucune colonne de type « ' + (act === 'deal-won' ? 'Gagné' : 'Perdu') + ' » : configurez-la dans les réglages.', { error: true }); break; }
        await moveDeal(deal.id, st.id, { index: 'end' });
        break;
      }
      case 'deal-reopen': {
        if (!deal) break;
        const opens = openStages();
        const st = opens[opens.length - 1];
        if (st) await moveDeal(deal.id, st.id, { index: 'end' });
        break;
      }
      case 'deal-dup': if (deal) await duplicateDeal(deal.id); break;
      case 'deal-archive': if (deal) await setArchived(deal.id, !deal.archived); break;
      case 'deal-copy': if (deal) await copyText(dealSummary(deal), 'Résumé copié'); break;
      case 'deal-del': if (deal) await deleteDeal(deal.id); break;
      case 'check-del': if (deal) { const did = deal.id; await patchChecklist(did, (l) => l.filter((x) => x.id !== id)); } break;
      case 'inline-cancel': S.newDealInline = null; refreshDeal(); break;
      case 'copy': await copyText(el.getAttribute('data-text') || ''); break;
      case 'new-contact': await newContactDialog(el.getAttribute('data-company') || null, !el.getAttribute('data-company')); break;
      case 'new-company': await newCompanyDialog(true); break;
      case 'new-deal-for': await createDeal({ companyId: el.getAttribute('data-company'), atTop: true }, true); break;
      case 'company-del': await deleteCompany(id); break;
      case 'contact-del': await deleteContact(id); break;
      case 'reset-co': S.companies.q = ''; S.companies.status = ''; renderCompanies(); break;
      case 'reset-ct': S.contacts.q = ''; renderContacts(); break;
      case 'set-me': S.prefs.meId = S.prefs.meId === id ? null : id; savePrefs(); renderAllSoon(); break;
      case 'set-bg': { const bg = el.getAttribute('data-bg'); if (BG_IDS.includes(bg)) { S.prefs.bg = bg; savePrefs(); applyBg(); renderAllSoon(); } break; }
      case 'member-add': await addMember(); break;
      case 'member-del': await deleteMember(id); break;
      case 'label-add': await addLabel(); break;
      case 'label-del': await deleteLabel(id); break;
      case 'stage-add': { const v = await formDialog({ title: 'Nouvelle étape', fields: [{ name: 'name', label: 'Nom', required: true }], submit: 'Ajouter' }); if (v) await addColumn(v.name); break; }
      case 'stage-up': await moveStage(id, -1); break;
      case 'stage-down': await moveStage(id, 1); break;
      case 'stage-del': await deleteStage(id); break;
      case 'export-json-copy': await copyText(exportJSONText(), 'JSON copié dans le presse-papiers'); break;
      case 'export-json-dl': await saveFile(exportName('json'), exportJSONText(), 'application/json'); break;
      case 'export-csv-dl': await saveFile(exportName('csv'), dealsCSV(), 'text/csv;charset=utf-8'); break;
      case 'export-csv-copy': await copyText(dealsCSV().replace(/^\ufeff/, ''), 'CSV copié dans le presse-papiers'); break;
      case 'import-pick': break; // le label ouvre le sélecteur de fichier
      case 'dismiss-banner': dismissed.add(id); renderBanners(); break;
      case 'reload': location.reload(); break;
      default: break;
    }
  }

  function onClick(ev) {
    const t = ev.target;
    if (S.suppressClick && t.closest('.card')) { ev.preventDefault(); ev.stopPropagation(); return; }
    // Popover
    if (popover && popover.el.contains(t)) {
      const p = t.closest('[data-pop]');
      if (p && !p.disabled) { onPopAction(p.getAttribute('data-pop'), p); return; }
      const c = t.closest('[data-pop-color]');
      if (c) { onPopAction('color-set', c); return; }
      const k = t.closest('[data-pop-kind]');
      if (k) { onPopAction('kind-set', k); return; }
      return;
    }
    const a = t.closest('[data-action]');
    if (a && !a.disabled && ev.currentTarget.contains(a)) { handleAction(a.getAttribute('data-action'), a, ev); return; }
    const close = t.closest('[data-close]');
    if (close) { const l = layerOf(close); if (l) closeLayer(l, 'close'); return; }
    const chip = t.closest('[data-chip]');
    if (chip) {
      const key = chip.getAttribute('data-chip');
      S.prefs.filters[key] = !S.prefs.filters[key];
      savePrefs();
      renderPipeline({ all: true, colls: new Set(), dealIds: new Set() });
      return;
    }
    const am = t.closest('[data-act-mine]');
    if (am) { S.prefs.actMine = !S.prefs.actMine; savePrefs(); renderActivities(); return; }
    const sort = t.closest('[data-sort]');
    if (sort) {
      const st = S.view === 'contacts' ? S.contacts : S.companies;
      const key = sort.getAttribute('data-sort');
      if (st.sort === key) st.dir = -st.dir; else { st.sort = key; st.dir = ['open', 'openAmt', 'won', 'last'].includes(key) ? -1 : 1; }
      if (S.view === 'contacts') renderContacts(); else renderCompanies();
      return;
    }
    const lbl = t.closest('label.check-text');
    if (lbl) { ev.preventDefault(); return; } // double-clic = édition ; la case se coche elle-même
    const card = t.closest('.card[data-deal-id]');
    if (card && !card.classList.contains('drag-ghost') && $('#board') && $('#board').contains(card)) { openDeal(card.getAttribute('data-deal-id'), { returnFocus: card }); return; }
    const row = t.closest('tr.row-link');
    if (row) { openDrawer(row.getAttribute('data-row') === 'contact' ? 'contact' : 'company', row.getAttribute('data-id'), { returnFocus: row }); return; }
    const pi = t.closest('.palette-item');
    if (pi) { const e = layerOf(pi); if (e) paletteChoose(e, +pi.getAttribute('data-i')); }
  }

  function onDblClick(ev) {
    const lbl = ev.target.closest('label.check-text');
    if (lbl && canEdit()) {
      S.editCheck = lbl.getAttribute('data-id');
      const e = dealEntry();
      if (e) { const host = $('#mChecklist', e.el); host._h = null; fillDeal(e, false); }
    }
  }

  function isField(el) {
    return !!(el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)));
  }

  function onKeyDown(ev) {
    const t = ev.target;
    // Ajout rapide
    if (t.matches('textarea[data-draft="quickAdd"]')) {
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); t.form.requestSubmit ? t.form.requestSubmit() : t.form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true })); return; }
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closeQuickAdd(); return; }
    }
    if (t.matches('input[data-draft="addColumn"]') && ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); S.drafts.addColumnOpen = false; renderBoard(DB()); const b = $('.add-column-btn'); if (b) b.focus(); return; }
    if (t.id === 'mTitle' && ev.key === 'Enter') { ev.preventDefault(); t.blur(); return; }
    if (t.matches('[data-check-edit]')) {
      if (ev.key === 'Enter') { ev.preventDefault(); commitCheckEdit(t); return; }
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); S.editCheck = null; refreshDeal(); return; }
    }
    if (t.matches('textarea[data-draft="composer"]') && ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); submitComposer(t.getAttribute('data-key')); return; }
    if (t.matches('form[data-form="task-add"] textarea') && ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); addStandaloneTask(t.form); return; }
    if (t.matches('.palette-input')) {
      const e = layerOf(t);
      if (ev.key === 'ArrowDown') { ev.preventDefault(); paletteMove(e, 1); return; }
      if (ev.key === 'ArrowUp') { ev.preventDefault(); paletteMove(e, -1); return; }
      if (ev.key === 'Enter') { ev.preventDefault(); paletteChoose(e); return; }
    }
    if (popover && popover.el.contains(t) && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')) {
      const items = $$('.menu-item:not([disabled]), .swatch', popover.el);
      const i = items.indexOf(document.activeElement);
      if (items.length) { ev.preventDefault(); items[(i + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus(); }
      return;
    }
    if (t.classList && t.classList.contains('card') && t.hasAttribute('data-deal-id')) {
      if (ev.altKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(ev.key)) { ev.preventDefault(); keyMoveCard(t, ev.key); return; }
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openDeal(t.getAttribute('data-deal-id'), { returnFocus: t }); return; }
    }
    if (t.matches('tr.row-link') && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); t.click(); return; }
    if (t.matches('[role="button"][data-action]') && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); t.click(); return; }
    if (t.matches('label[data-action="import-pick"]') && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); const f = $('#importFile'); if (f) f.click(); }
  }

  function commitCheckEdit(inp) {
    const itemId = inp.getAttribute('data-check-edit');
    const text = String(inp.value || '').trim();
    S.editCheck = null;
    if (!S.openDealId) return;
    const did = S.openDealId;
    if (!text) { patchChecklist(did, (l) => l.filter((x) => x.id !== itemId)); return; }
    patchChecklist(did, (l) => l.map((x) => (x.id === itemId ? Object.assign({}, x, { text }) : x)));
  }

  function onInput(ev) {
    const t = ev.target;
    if (t.classList.contains('autosize')) autosize(t);
    if (t.id === 'pipeSearch') { S.prefs.filters.q = t.value; savePrefsSoon(); renderBoardSoon(); return; }
    if (t.hasAttribute('data-filter-co')) { if (t.getAttribute('data-filter-co') === 'q') { S.companies.q = t.value; renderCompanies(); } return; }
    if (t.hasAttribute('data-filter-ct')) { S.contacts.q = t.value; renderContacts(); return; }
    const dr = t.getAttribute('data-draft');
    if (dr) {
      if (dr === 'quickAdd') { const f = t.closest('[data-stage-id]'); if (f) S.drafts.quickAdd[f.getAttribute('data-stage-id')] = t.value; }
      else if (dr === 'addColumn') S.drafts.addColumn = t.value;
      else if (dr === 'composer') composerDraft(t.getAttribute('data-key')).text = t.value;
      else if (dr === 'composerDue') composerDraft(t.getAttribute('data-key')).due = t.value;
      else if (dr === 'task') S.drafts.task = t.value;
      return;
    }
    if (t.hasAttribute('data-live') && t.hasAttribute('data-edit')) { scheduleLive(t); return; }
    if (t.matches('.palette-input')) { const e = layerOf(t); if (e) { e.data.sel = 0; renderPalette(e); } }
  }

  function onChange(ev) {
    const t = ev.target;
    if (t.hasAttribute('data-edit')) { commitField(t); return; }
    const f = t.getAttribute('data-filter');
    if (f) { S.prefs.filters[f] = t.value; savePrefs(); renderPipeline({ all: true, colls: new Set(), dealIds: new Set() }); return; }
    if (t.getAttribute('data-filter-co') === 'status') { S.companies.status = t.value; renderCompanies(); return; }
    if (t.hasAttribute('data-act-type')) { S.prefs.actType = t.value; savePrefs(); renderActivities(); return; }
    const dr = t.getAttribute('data-draft');
    if (dr === 'composerDone') { composerDraft(t.getAttribute('data-key')).done = t.checked; return; }
    if (dr === 'composerDue') { composerDraft(t.getAttribute('data-key')).due = t.value; return; }
    const ch = t.getAttribute('data-change');
    if (ch === 'check-toggle') {
      const itemId = t.getAttribute('data-id');
      const did = S.openDealId;
      if (did) patchChecklist(did, (l) => l.map((x) => (x.id === itemId ? Object.assign({}, x, { done: t.checked }) : x)));
      return;
    }
    if (ch === 'task-toggle') { toggleTask(t.getAttribute('data-id'), t.checked); return; }
    if (ch === 'import-file') importFile(t);
  }

  async function onSubmit(ev) {
    const form = ev.target;
    const kind = form.getAttribute('data-form');
    if (form.hasAttribute('data-pop-form')) { ev.preventDefault(); onPopSubmit(form); return; }
    if (!kind) return;
    ev.preventDefault();
    if (kind === 'quick-add') {
      const ta = $('textarea', form);
      const text = ta.value;
      const sid = form.getAttribute('data-stage-id');
      ta.value = '';
      S.drafts.quickAdd[sid] = '';
      autosize(ta);
      await quickAdd(sid, text);
      return;
    }
    if (kind === 'add-column') {
      const inp = $('input', form);
      const name = inp.value;
      inp.value = '';
      S.drafts.addColumn = '';
      await addColumn(name);
      return;
    }
    if (kind === 'check-add') {
      const inp = $('input', form);
      const text = String(inp.value || '').trim();
      if (!text || !S.openDealId) return;
      inp.value = '';
      await patchChecklist(S.openDealId, (l) => l.concat([{ id: uid(), text, done: false }]));
      return;
    }
    if (kind === 'inline-company') {
      const name = String($('input', form).value || '').trim();
      if (!name) return;
      const did = form.getAttribute('data-id');
      const c = { id: uid(), name, status: 'prospect', sector: '', city: '', website: '', size: '', notes: '' };
      S.newDealInline = null;
      await put('companies', c);
      await patch('deals', did, { companyId: c.id, contactId: null });
      flashSaved();
      refreshDeal();
      return;
    }
    if (kind === 'inline-contact') {
      const full = String($('input', form).value || '').trim();
      if (!full) return;
      const did = form.getAttribute('data-id');
      const d = Store.get('deals', did);
      const parts = full.split(/\s+/);
      const c = { id: uid(), firstName: parts.length > 1 ? parts.slice(0, -1).join(' ') : '', lastName: parts.length > 1 ? parts[parts.length - 1] : parts[0], role: '', companyId: d ? d.companyId || null : null, email: '', phone: '', notes: '' };
      S.newDealInline = null;
      await put('contacts', c);
      await patch('deals', did, { contactId: c.id });
      flashSaved();
      refreshDeal();
      return;
    }
    if (kind === 'task-add') { await addStandaloneTask(form); }
  }

  function onFocusOut(ev) {
    const t = ev.target;
    if (t.matches && t.matches('[data-check-edit]') && t.isConnected && S.editCheck) commitCheckEdit(t);
  }

  function onGlobalKeyDown(ev) {
    if (ev.key === 'Escape') {
      if (S.drag) { ev.preventDefault(); cancelDrag(); return; }
      if (pending) { detach(pending); }
      if (popover) { ev.preventDefault(); closePopover(true); return; }
      if (layers.length) { ev.preventDefault(); closeLayer(topLayer(), 'escape'); return; }
      return;
    }
    if (ev.key === 'Tab' && layers.length) { trapFocus(ev); return; }
    const mod = ev.ctrlKey || ev.metaKey;
    if (mod && !ev.altKey && (ev.key === 'k' || ev.key === 'K')) { ev.preventDefault(); openPalette(); return; }
    if (isField(ev.target)) return;
    if (mod && !ev.shiftKey && (ev.key === 'z' || ev.key === 'Z')) { ev.preventDefault(); undoLast(); return; }
    if (mod || ev.altKey) return;
    if (layers.length && ev.key !== '?') return;
    if (ev.key === 'n' || ev.key === 'N') { ev.preventDefault(); newDealGlobal(); return; }
    if (ev.key === '/') { ev.preventDefault(); openPalette(); return; }
    if (ev.key === '?') { ev.preventDefault(); openHelp(); }
  }

  function onDocPointerDown(ev) {
    if (popover && !popover.el.contains(ev.target) && !(popover.anchor && popover.anchor.contains(ev.target))) closePopover();
    const card = ev.target.closest && ev.target.closest('#board .card[data-deal-id]');
    if (card) onCardPointerDown(ev, card);
  }

  function bindEvents() {
    const main = $('#main');
    const layer = $('#layer');
    [main, layer].forEach((root) => {
      if (!root) return;
      root.addEventListener('click', onClick);
      root.addEventListener('dblclick', onDblClick);
      root.addEventListener('keydown', onKeyDown);
      root.addEventListener('input', onInput);
      root.addEventListener('change', onChange);
      root.addEventListener('submit', onSubmit);
      root.addEventListener('focusout', onFocusOut);
    });
    const banners = $('#banners');
    if (banners) banners.addEventListener('click', onClick);
    document.addEventListener('keydown', onGlobalKeyDown);
    document.addEventListener('pointerdown', onDocPointerDown);
    document.addEventListener('touchmove', (ev) => { if (S.drag) ev.preventDefault(); }, { passive: false });
    document.addEventListener('contextmenu', (ev) => { if (S.drag || (pending && pending.touch)) ev.preventDefault(); });
    window.addEventListener('hashchange', onHashChange);
    window.addEventListener('resize', () => { if (popover) positionPopover(); });
    window.addEventListener('scroll', (ev) => {
      if (!popover || (ev.target && ev.target.nodeType === 1 && popover.el.contains(ev.target))) return;
      if (!popover.anchor.isConnected) { closePopover(); return; }
      const r = popover.anchor.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) closePopover(); else positionPopover();
    }, true);
    const sb = $('#searchBtn');
    if (sb) sb.addEventListener('click', openPalette);
    const nb = $('#newDealBtn');
    if (nb) nb.addEventListener('click', newDealGlobal);
    if (/Mac|iPhone|iPad/.test(navigator.platform || '')) { const k = $('#searchBtn .kbd'); if (k) k.textContent = '⌘ K'; }
    // Rafraîchit les dates relatives (« il y a 2 min ») sans toucher aux champs
    setInterval(() => { if (!document.hidden && READY() && S.view !== 'pipeline' && !S.drag) renderAllSoon(); }, 60000);
  }

  /* =====================================================================
   * 24. STATUT DU STORE, HOT RELOAD, DÉMARRAGE
   * ===================================================================== */

  function onStoreChange(evt) {
    touch();
    invalidate(evt && evt.coll, evt && evt.ids);
  }
  function onStatus() {
    const st = status();
    const prev = S.lastStatus;
    S.lastStatus = st;
    updateSync();
    renderBanners();
    if (prev.ready !== st.ready || prev.readOnly !== st.readOnly || prev.mode !== st.mode) {
      touch();
      if (st.readOnly) { cancelDrag(); closePopover(); }
      renderAllSoon();
    }
  }

  function hotSnapshot() {
    const drawer = layers.slice().reverse().find((l) => l.kind === 'drawer');
    return {
      view: S.view,
      openDealId: S.openDealId,
      openDrawer: drawer ? { type: drawer.data.type, id: drawer.data.id } : null,
      drafts: clone(S.drafts)
    };
  }

  function restore(data) {
    if (!data) return;
    const db = DB();
    if (data.openDrawer && data.openDrawer.id) {
      const ok = data.openDrawer.type === 'contact' ? db.contactById.has(data.openDrawer.id) : db.companyById.has(data.openDrawer.id);
      if (ok) openDrawer(data.openDrawer.type === 'contact' ? 'contact' : 'company', data.openDrawer.id);
    }
    if (data.openDealId && db.dealById.has(data.openDealId)) openDeal(data.openDealId);
  }

  function start(data) {
    if (S.started) return;
    S.started = true;
    data = data && typeof data === 'object' ? data : {};
    loadPrefs();
    applyBg();
    if (data.drafts && typeof data.drafts === 'object') {
      const d = data.drafts;
      S.drafts.composer = d.composer && typeof d.composer === 'object' ? d.composer : {};
      S.drafts.quickAdd = d.quickAdd && typeof d.quickAdd === 'object' ? d.quickAdd : {};
      S.drafts.quickAddOpen = typeof d.quickAddOpen === 'string' ? d.quickAddOpen : null;
      S.drafts.addColumnOpen = !!d.addColumnOpen;
      S.drafts.addColumn = typeof d.addColumn === 'string' ? d.addColumn : '';
      S.drafts.task = typeof d.task === 'string' ? d.task : '';
    }
    bindEvents();
    try { if (window.claude && window.claude.hot && typeof window.claude.hot.snapshot === 'function') window.claude.hot.snapshot(hotSnapshot); } catch (e) { /* ignore */ }
    const v = viewFromHash() || (VIEWS.includes(data.view) ? data.view : null) || S.prefs.lastView || 'pipeline';
    setView(v);
    if (!storeOk()) {
      const host = $('#banners');
      if (host) host.innerHTML = '<div class="banner" data-tone="error">' + icon('x-circle') + '<span>Le module de stockage n\'a pas pu être chargé. Rechargez la page.</span><button class="link-btn" type="button" data-action="reload">Recharger</button></div>';
      const sync = $('#sync');
      if (sync) { sync.setAttribute('data-state', 'error'); const l = $('.sync-label', sync); if (l) l.textContent = SYNC_LABELS.error; }
      return;
    }
    Store.on(onStoreChange);
    if (typeof Store.onStatus === 'function') Store.onStatus(onStatus);
    if (typeof Store.onError === 'function') Store.onError(onWriteError);
    onStatus();
    let restored = false;
    const doRestore = () => { if (restored) return; restored = true; restore(data); };
    Promise.resolve().then(() => Store.init()).then(() => {
      onStatus();
      touch();
      renderAllSoon();
      if (READY()) requestAnimationFrame(doRestore);
      else if (typeof Store.whenReady === 'function') Store.whenReady().then(() => requestAnimationFrame(doRestore));
    }).catch((e) => {
      if (window.console) console.error('[Kirving CRM] init', e);
      onStatus();
      toast('Initialisation du stockage impossible.', { error: true });
    });
  }

  function boot() {
    const hot = window.claude && window.claude.hot;
    if (hot && typeof hot.ready === 'function') hot.ready(start);
    else start((hot && hot.data) || {});
  }

  // Petit point d'accès de diagnostic (lecture seule) pour les tests.
  window.KirvingCRM = { version: 1, state: () => ({ view: S.view, openDealId: S.openDealId, layers: layers.map((l) => l.kind), undo: undoStack.length }) };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
