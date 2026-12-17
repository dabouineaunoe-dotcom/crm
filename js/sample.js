/*
 * Kirving CRM — référentiels par défaut et données d'exemple (window.Sample)
 *
 * Sample.defaults()          → { stages, labels, members }  (pipeline Kirving, ids neufs)
 * Sample.dataset(today?)     → { stages, labels, members, companies, contacts, deals, activities }
 *                              tous `sample: true`, dates relatives à `today`, ids déterministes
 *                              (préfixe « s ») pour qu'un double chargement ne duplique rien.
 *
 * Classic script, aucune écriture : c'est l'appelant qui fait Store.put().
 */
(function (global) {
  'use strict';

  var STAGES = [
    { key: 'prospect', name: 'Prospect', kind: 'open', probability: 10, color: 'slate' },
    { key: 'qualif', name: 'Qualification', kind: 'open', probability: 25, color: 'blue' },
    { key: 'propal', name: 'Proposition envoyée', kind: 'open', probability: 50, color: 'sky' },
    { key: 'nego', name: 'Négociation', kind: 'open', probability: 75, color: 'orange' },
    { key: 'won', name: 'Gagné', kind: 'won', probability: 100, color: 'green' },
    { key: 'lost', name: 'Perdu', kind: 'lost', probability: 0, color: 'red' }
  ];

  var LABELS = [
    { key: 'audros', name: 'Audros V2026', color: '#3172E1' },
    { key: 'strat', name: 'Stratégique', color: '#F46617' },
    { key: 'recur', name: 'Récurrent', color: '#0F9D58' },
    { key: 'ao', name: 'Appel d\'offres', color: '#232931' },
    { key: 'urgent', name: 'Urgent', color: '#D93025' },
    { key: 'partner', name: 'Partenaire', color: '#0E9AA7' }
  ];

  var OFFERS = ['PLM/GED (Audros)', 'Applications métiers', 'IA & automatisation', 'TMA & support', 'Formation', 'Conseil'];
  var SOURCES = ['Client existant', 'Partenaire Visiativ', 'Bouche-à-oreille', 'Salon', 'Site web', 'Prospection'];
  var LOST_REASONS = ['Prix', 'Concurrent', 'Pas de budget', 'Projet abandonné', 'Sans suite', 'Autre'];

  function newId() {
    if (global.Store && typeof global.Store.uid === 'function') return global.Store.uid();
    var s = '';
    for (var i = 0; i < 8; i++) s += '0123456789abcdefghijklmnopqrstuvwxyz'.charAt(Math.floor(Math.random() * 36));
    return Date.now().toString(36) + s;
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  // Date seule au format local YYYY-MM-DD (jamais toISOString).
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  function defaults() {
    return {
      stages: STAGES.map(function (s, i) {
        return { id: newId(), name: s.name, order: (i + 1) * 1000, color: s.color, kind: s.kind, probability: s.probability, wipLimit: null };
      }),
      labels: LABELS.map(function (l) { return { id: newId(), name: l.name, color: l.color }; }),
      members: [{ id: newId(), name: 'Moi', initials: 'MO', color: '#3172E1' }]
    };
  }

  function dataset(today) {
    var now = today && typeof today.getTime === 'function' && !isNaN(today.getTime()) ? new Date(today.getTime()) : new Date();
    var Y = now.getFullYear(), M = now.getMonth(), D = now.getDate();

    // --- Aides de dates (toutes relatives à `now`) ---
    function dayDate(offset) { return new Date(Y, M, D + offset); }
    function day(offset) { return ymd(dayDate(offset)); }
    function clampPast(d) { return d.getTime() > now.getTime() ? new Date(now.getTime()) : d; }
    function isoDaysAgo(n, hour, minute) {
      return clampPast(new Date(Y, M, D - n, hour == null ? 10 : hour, minute || 0)).toISOString();
    }
    // Un jour du mois (M - n), à 11 h ; n = 0 → plus tôt dans le mois courant.
    function monthsAgo(n, dom) {
      if (n === 0) return clampPast(new Date(Y, M, Math.max(1, D - 3), 11, 0));
      var last = new Date(Y, M - n + 1, 0).getDate();
      return new Date(Y, M - n, Math.min(dom || 15, last), 11, 0);
    }
    function minusDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() - n, 9, 30); }

    // --- Référentiels ---
    var stage = {};
    var stages = STAGES.map(function (s, i) {
      var doc = { id: 'sstg' + (i + 1), name: s.name, order: (i + 1) * 1000, color: s.color, kind: s.kind, probability: s.probability, wipLimit: s.key === 'nego' ? 4 : null, sample: true, createdAt: isoDaysAgo(400) };
      stage[s.key] = doc.id;
      return doc;
    });

    var label = {};
    var labels = LABELS.map(function (l, i) {
      var doc = { id: 'slab' + (i + 1), name: l.name, color: l.color, sample: true, createdAt: isoDaysAgo(400) };
      label[l.key] = doc.id;
      return doc;
    });

    var memberDefs = [
      { key: 'camille', name: 'Camille Rey', initials: 'CR', color: '#3172E1' },
      { key: 'julien', name: 'Julien Morel', initials: 'JM', color: '#F46617' },
      { key: 'sophie', name: 'Sophie Garnier', initials: 'SG', color: '#0E9AA7' },
      { key: 'thomas', name: 'Thomas Brun', initials: 'TB', color: '#0F9D58' }
    ];
    var member = {};
    var members = memberDefs.map(function (m, i) {
      var doc = { id: 'smbr' + (i + 1), name: m.name, initials: m.initials, color: m.color, sample: true, createdAt: isoDaysAgo(400) };
      member[m.key] = doc.id;
      return doc;
    });

    // --- Entreprises (fictives, Auvergne-Rhône-Alpes) ---
    var companyDefs = [
      { key: 'amp', name: 'Alpes Mécanique Précision', status: 'client', sector: 'Mécanique de précision', city: 'Voiron', website: 'https://exemple.fr/alpes-mecanique', size: '51-250',
        notes: 'Client Audros depuis 2019, environ 40 utilisateurs CAO. Bureau d\'études très moteur sur la migration V2026.' },
      { key: 'dh', name: 'Dauphiné Hydraulique', status: 'client', sector: 'Hydraulique industrielle', city: 'Grenoble', website: 'https://exemple.fr/dauphine-hydraulique', size: '251-1000',
        notes: 'ERP Sage X3. Projet d\'interface PLM / ERP porté par la DSI. Contrat de TMA annuel.' },
      { key: 'sc', name: 'Savoie Composites', status: 'prospect', sector: 'Matériaux composites', city: 'Chambéry', website: 'https://exemple.fr/savoie-composites', size: '51-250',
        notes: 'Documentation qualité éparpillée (serveur de fichiers + Excel). Rencontrés au salon Global Industrie.' },
      { key: 'adi', name: 'Annecy Décolletage Industrie', status: 'client', sector: 'Décolletage', city: 'Annecy', website: 'https://exemple.fr/annecy-decolletage', size: '11-50',
        notes: 'Application de gestion des outillages livrée cette année. Intérêt pour l\'IA côté SAV.' },
      { key: 'rpa', name: 'Rhône Process Automation', status: 'prospect', sector: 'Automatismes et robotique', city: 'Lyon', website: 'https://exemple.fr/rhone-process', size: '251-1000',
        notes: 'Plusieurs milliers de notices techniques à indexer. Décision prise au siège.' },
      { key: 'vi', name: 'Vercors Ingénierie', status: 'partenaire', sector: 'Bureau d\'études', city: 'Grenoble', website: 'https://exemple.fr/vercors-ingenierie', size: '11-50',
        notes: 'Partenaire intégrateur : recommande Kirving pour les développements AUPL.' }
    ];
    var company = {};
    var companies = companyDefs.map(function (c, i) {
      var doc = { id: 'scmp' + (i + 1), name: c.name, status: c.status, sector: c.sector, city: c.city, website: c.website, size: c.size, notes: c.notes, sample: true, createdAt: isoDaysAgo(380 - i * 30) };
      company[c.key] = doc.id;
      return doc;
    });

    // --- Contacts ---
    var contactDefs = [
      { key: 'mfaure', first: 'Marc', last: 'Faure', role: 'Responsable bureau d\'études', co: 'amp' },
      { key: 'ilambert', first: 'Isabelle', last: 'Lambert', role: 'Directrice des systèmes d\'information', co: 'dh' },
      { key: 'pgirard', first: 'Pierre', last: 'Girard', role: 'Administrateur PLM', co: 'dh' },
      { key: 'echevalier', first: 'Émilie', last: 'Chevalier', role: 'Responsable qualité', co: 'sc' },
      { key: 'nroux', first: 'Nicolas', last: 'Roux', role: 'Directeur industriel', co: 'sc' },
      { key: 'abonnet', first: 'Aurélie', last: 'Bonnet', role: 'Directrice générale', co: 'adi' },
      { key: 'lmercier', first: 'Laurent', last: 'Mercier', role: 'Responsable méthodes', co: 'adi' },
      { key: 'cperrin', first: 'Claire', last: 'Perrin', role: 'Responsable documentation technique', co: 'rpa' },
      { key: 'fblanc', first: 'François', last: 'Blanc', role: 'Gérant', co: 'vi' }
    ];
    function slug(s) {
      return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]/g, '');
    }
    var contact = {};
    var contacts = contactDefs.map(function (c, i) {
      var doc = {
        id: 'sctc' + (i + 1), firstName: c.first, lastName: c.last, role: c.role, companyId: company[c.co],
        email: slug(c.first) + '.' + slug(c.last) + '@exemple.fr', phone: '04 76 00 00 ' + pad(11 + i * 3),
        notes: '', sample: true, createdAt: isoDaysAgo(360 - i * 20)
      };
      contact[c.key] = doc.id;
      return doc;
    });
    contacts[0].notes = 'Préfère être appelé le matin. Interlocuteur technique principal.';
    contacts[1].notes = 'Décisionnaire budget informatique.';
    contacts[7].notes = 'A demandé une démonstration sur leurs propres notices.';

    // --- Affaires ---
    function checklist(prefix, items) {
      return items.map(function (it, i) { return { id: prefix + 'c' + (i + 1), text: it[0], done: !!it[1] }; });
    }
    var dealDefs = [
      // Prospect
      { key: 'd1', title: 'Assistant IA documentaire (notices techniques)', st: 'prospect', co: 'rpa', ct: 'cperrin', amount: 18000, close: 45, owner: 'sophie',
        labels: [], offer: 'IA & automatisation', source: 'Salon', priority: 'normal', created: 12,
        description: 'Recherche en langage naturel dans ~3 000 notices PDF, avec citation des sources. Démonstrateur à proposer.',
        checklist: [['Récupérer un échantillon de notices', true], ['Maquette de recherche', false], ['Chiffrage', false]] },
      { key: 'd2', title: 'Audit GED et reprise documentaire', st: 'prospect', co: 'sc', ct: 'echevalier', amount: 9500, close: 60, owner: 'thomas',
        labels: [], offer: 'Conseil', source: 'Site web', priority: 'low', created: 8,
        description: 'Audit de l\'existant documentaire qualité (serveur de fichiers, Excel) avant choix d\'une GED.', checklist: [] },
      // Qualification
      { key: 'd3', title: 'Migration Audros V2026', st: 'qualif', co: 'amp', ct: 'mfaure', amount: 45000, close: 30, owner: 'camille',
        labels: ['audros', 'strat'], offer: 'PLM/GED (Audros)', source: 'Client existant', priority: 'high', created: 25,
        description: 'Montée de version V2024 → V2026 : reprise des triggers AUPL, recette des connecteurs CAO, formation des key users.',
        checklist: [['Inventaire des scripts AUPL', true], ['Audit des connecteurs CAO', true], ['Plan de recette', false], ['Planning de bascule', false], ['Proposition chiffrée', false]] },
      { key: 'd4', title: 'Intégration Visiativ PLM / ERP Sage X3', st: 'qualif', co: 'dh', ct: 'ilambert', amount: 62000, close: -5, owner: 'julien',
        labels: ['partner', 'strat'], offer: 'PLM/GED (Audros)', source: 'Partenaire Visiativ', priority: 'high', created: 40,
        description: 'Synchronisation articles et nomenclatures entre Visiativ PLM et Sage X3 (services web JSON côté serveur).',
        checklist: [['Atelier de cadrage avec la DSI', true], ['Cartographie des flux', false], ['Prototype d\'échange articles', false]] },
      { key: 'd5', title: 'Formation AUPL — développeurs internes', st: 'qualif', co: 'adi', ct: 'lmercier', amount: 4800, close: 20, owner: 'thomas',
        labels: [], offer: 'Formation', source: 'Client existant', priority: 'normal', created: 15,
        description: '3 jours : triggers, menus, librairies client, bonnes pratiques de déploiement.', checklist: [] },
      // Proposition envoyée
      { key: 'd6', title: 'Application de suivi qualité sur mesure', st: 'propal', co: 'sc', ct: 'nroux', amount: 38000, close: 12, owner: 'camille',
        labels: ['ao'], offer: 'Applications métiers', source: 'Prospection', priority: 'normal', created: 55,
        description: 'Non-conformités, actions correctives et tableaux de bord qualité, accessible sur tablette en atelier.',
        checklist: [['Réponse à l\'appel d\'offres déposée', true], ['Soutenance', false]] },
      { key: 'd7', title: 'Workflow ECR / ECO dans Audros', st: 'propal', co: 'dh', ct: 'pgirard', amount: 16500, close: 5, owner: 'julien',
        labels: ['audros'], offer: 'PLM/GED (Audros)', source: 'Client existant', priority: 'normal', created: 30,
        description: 'Demandes et ordres de modification avec circuit de validation, notifications et historique.',
        checklist: [['Modélisation du circuit', true], ['Maquette des écrans', true], ['Relance proposition', false]] },
      { key: 'd8', title: 'Portail fournisseurs (dépôt de plans)', st: 'propal', co: 'rpa', ct: 'cperrin', amount: 27000, close: -3, owner: 'sophie',
        labels: [], offer: 'Applications métiers', source: 'Bouche-à-oreille', priority: 'normal', created: 48,
        description: 'Portail sécurisé pour l\'échange de plans et d\'indices avec les sous-traitants.', checklist: [] },
      // Négociation
      { key: 'd9', title: 'TMA Audros 2027 — contrat annuel', st: 'nego', co: 'amp', ct: 'mfaure', amount: 24000, close: 7, owner: 'camille',
        labels: ['recur'], offer: 'TMA & support', source: 'Client existant', priority: 'high', created: 35,
        description: 'Renouvellement de la TMA : 20 jours/an, support N2 et évolutions mineures.',
        checklist: [['Bilan TMA 2026 envoyé', true], ['Validation du volume de jours', true], ['Bon de commande', false]] },
      { key: 'd10', title: 'Chatbot IA pour le support SAV', st: 'nego', co: 'adi', ct: 'abonnet', amount: 14500, close: 2, owner: 'sophie',
        labels: ['urgent'], offer: 'IA & automatisation', source: 'Site web', priority: 'high', created: 28,
        description: 'Assistant de premier niveau branché sur la base de connaissances SAV, avec escalade vers un technicien.',
        checklist: [['Démo sur données réelles', true], ['Ajustement du périmètre', false]] },
      // Gagné (réparti sur 12 mois pour la courbe du tableau de bord)
      { key: 'd11', title: 'Connecteur CAO SolidWorks ↔ Audros', st: 'won', co: 'amp', ct: 'mfaure', amount: 21000, won: 0, cycle: 52, owner: 'julien',
        labels: ['audros'], offer: 'PLM/GED (Audros)', source: 'Client existant', priority: 'normal',
        description: 'Rangement automatique des assemblages et mise à jour des propriétés.', checklist: [['Kick-off', true]] },
      { key: 'd12', title: 'TMA Audros 2026 — renouvellement', st: 'won', co: 'dh', ct: 'pgirard', amount: 22000, won: 1, cycle: 30, owner: 'camille',
        labels: ['recur'], offer: 'TMA & support', source: 'Client existant', priority: 'normal', description: '', checklist: [] },
      { key: 'd13', title: 'Application de gestion des outillages', st: 'won', co: 'adi', ct: 'abonnet', amount: 48000, won: 3, cycle: 75, owner: 'thomas',
        labels: ['strat'], offer: 'Applications métiers', source: 'Bouche-à-oreille', priority: 'normal',
        description: 'Suivi des outillages, durées de vie et réaffûtages, avec saisie mobile en atelier.', checklist: [] },
      { key: 'd14', title: 'Formation administrateurs Audros', st: 'won', co: 'vi', ct: 'fblanc', amount: 6400, won: 5, cycle: 21, owner: 'thomas',
        labels: ['partner'], offer: 'Formation', source: 'Partenaire Visiativ', priority: 'low', description: '', checklist: [] },
      { key: 'd15', title: 'Migration Audros V2024 → V2025', st: 'won', co: 'dh', ct: 'ilambert', amount: 72000, won: 8, cycle: 90, owner: 'julien',
        labels: ['audros', 'strat'], offer: 'PLM/GED (Audros)', source: 'Client existant', priority: 'high', description: '', checklist: [] },
      { key: 'd16', title: 'Automatisation des nomenclatures par IA', st: 'won', co: 'amp', ct: 'mfaure', amount: 15600, won: 11, cycle: 45, owner: 'sophie',
        labels: [], offer: 'IA & automatisation', source: 'Client existant', priority: 'normal', description: '', checklist: [] },
      // Perdu
      { key: 'd17', title: 'Refonte de l\'intranet documentaire', st: 'lost', co: 'rpa', ct: 'cperrin', amount: 33000, lost: 2, cycle: 60, owner: 'sophie',
        labels: ['ao'], offer: 'Applications métiers', source: 'Prospection', priority: 'normal', lostReason: 'Concurrent',
        description: 'Retenu : un éditeur national avec une solution standard.', checklist: [] },
      { key: 'd18', title: 'Déploiement PLM multisite', st: 'lost', co: 'sc', ct: 'nroux', amount: 120000, lost: 4, cycle: 80, owner: 'camille',
        labels: ['strat'], offer: 'PLM/GED (Audros)', source: 'Salon', priority: 'high', lostReason: 'Pas de budget',
        description: 'Projet reporté à 2028 faute de budget d\'investissement.', checklist: [] }
    ];

    var deal = {};
    var orderInStage = {};
    var deals = dealDefs.map(function (d, i) {
      var id = 'sdl' + (i + 1 < 10 ? '0' : '') + (i + 1);
      deal[d.key] = id;
      orderInStage[d.st] = (orderInStage[d.st] || 0) + 1000;
      var wonAt = null, lostAt = null, closeDate = '', createdAt;
      if (d.st === 'won') {
        var w = monthsAgo(d.won, 8 + (i * 5) % 18);
        wonAt = w.toISOString();
        closeDate = ymd(w);
        createdAt = minusDays(w, d.cycle).toISOString();
      } else if (d.st === 'lost') {
        var l = monthsAgo(d.lost, 12);
        lostAt = l.toISOString();
        closeDate = ymd(l);
        createdAt = minusDays(l, d.cycle).toISOString();
      } else {
        closeDate = day(d.close);
        createdAt = isoDaysAgo(d.created, 9 + (i % 7), 15);
      }
      return {
        id: id, title: d.title, stageId: stage[d.st], order: orderInStage[d.st],
        companyId: company[d.co] || null, contactId: contact[d.ct] || null,
        amount: d.amount, probability: null, closeDate: closeDate,
        ownerId: member[d.owner] || null,
        labels: d.labels.map(function (k) { return label[k]; }),
        offer: d.offer, source: d.source, priority: d.priority,
        description: d.description || '',
        checklist: checklist(id, d.checklist || []),
        archived: false, wonAt: wonAt, lostAt: lostAt, lostReason: d.lostReason || '',
        sample: true, createdAt: createdAt
      };
    });
    // Une probabilité ajustée à la main, pour l'exemple.
    deals[2].probability = 40;

    // --- Activités ---
    // ago = jours écoulés depuis la création ; due = échéance relative (tâches)
    var actDefs = [
      { type: 'tache', text: 'Relancer Isabelle Lambert sur le cadrage PLM / ERP', deal: 'd4', ct: 'ilambert', due: -3, ago: 9, author: 'julien' },
      { type: 'tache', text: 'Envoyer la proposition révisée du portail fournisseurs', deal: 'd8', ct: 'cperrin', due: -1, ago: 6, author: 'sophie' },
      { type: 'tache', text: 'Préparer la démo du chatbot SAV sur la base de connaissances', deal: 'd10', ct: 'abonnet', due: 0, ago: 4, author: 'sophie' },
      { type: 'tache', text: 'Appeler Marc Faure : volume de jours TMA 2027', deal: 'd9', ct: 'mfaure', due: 0, ago: 3, author: 'camille' },
      { type: 'tache', text: 'Finaliser le plan de recette Audros V2026', deal: 'd3', ct: 'mfaure', due: 2, ago: 5, author: 'camille' },
      { type: 'tache', text: 'Relancer Pierre Girard sur la proposition ECR / ECO', deal: 'd7', ct: 'pgirard', due: 5, ago: 2, author: 'julien' },
      { type: 'tache', text: 'Planifier la soutenance de l\'appel d\'offres qualité', deal: 'd6', ct: 'nroux', due: 20, ago: 1, author: 'camille' },
      { type: 'tache', text: 'Mettre à jour la fiche partenaire Vercors Ingénierie', co: 'vi', due: '', ago: 10, author: 'thomas' },
      { type: 'tache', text: 'Envoyer le support de formation AUPL', deal: 'd5', ct: 'lmercier', due: -6, ago: 14, author: 'thomas', done: true },
      { type: 'appel', text: 'Appel avec Marc : la DSI valide le principe d\'une migration au T1. Attente du planning de gel des modifications.', deal: 'd3', ct: 'mfaure', ago: 2, author: 'camille' },
      { type: 'reunion', text: 'Atelier de cadrage à Grenoble avec la DSI et l\'administrateur PLM.\nPoints ouverts : codification des articles, fréquence de synchronisation.', deal: 'd4', ct: 'ilambert', ago: 11, author: 'julien' },
      { type: 'email', text: 'Proposition ECR / ECO envoyée (v2) avec option notifications Teams.', deal: 'd7', ct: 'pgirard', ago: 7, author: 'julien' },
      { type: 'note', text: 'Concurrent identifié sur le suivi qualité : solution SaaS généraliste. Notre atout : intégration au PLM existant.', deal: 'd6', ago: 9, author: 'camille' },
      { type: 'reunion', text: 'Démo de l\'assistant IA sur 50 notices : très bon accueil, besoin de citer la page source.', deal: 'd1', ct: 'cperrin', ago: 5, author: 'sophie' },
      { type: 'note', text: 'Bilan TMA 2026 : 18 jours consommés sur 20, satisfaction élevée.', deal: 'd9', ago: 15, author: 'camille' },
      { type: 'appel', text: 'Aurélie Bonnet souhaite démarrer le chatbot avant la saison haute.', deal: 'd10', ct: 'abonnet', ago: 3, author: 'sophie' },
      { type: 'email', text: 'Compte rendu de la visite d\'atelier envoyé à Émilie Chevalier.', deal: 'd2', ct: 'echevalier', ago: 6, author: 'thomas' },
      { type: 'note', text: 'Vercors Ingénierie nous recommande pour deux projets AUPL au printemps.', co: 'vi', ct: 'fblanc', ago: 20, author: 'thomas' }
    ];
    var dealByKey = {};
    dealDefs.forEach(function (d) { dealByKey[d.key] = d; });
    var activities = actDefs.map(function (a, i) {
      var dealDef = a.deal ? dealByKey[a.deal] : null;
      var coKey = a.co || (dealDef ? dealDef.co : null);
      return {
        id: 'sact' + (i + 1 < 10 ? '0' : '') + (i + 1),
        type: a.type, text: a.text,
        dealId: a.deal ? deal[a.deal] : null,
        companyId: coKey ? company[coKey] : null,
        contactId: a.ct ? contact[a.ct] : null,
        dueDate: a.type === 'tache' && a.due !== '' && a.due != null ? day(a.due) : '',
        done: !!a.done,
        authorId: member[a.author] || null,
        sample: true,
        createdAt: isoDaysAgo(a.ago, 8 + (i % 9), (i * 7) % 60)
      };
    });

    return {
      stages: stages, labels: labels, members: members,
      companies: companies, contacts: contacts, deals: deals, activities: activities
    };
  }

  global.Sample = {
    defaults: defaults,
    dataset: dataset,
    OFFERS: OFFERS.slice(),
    SOURCES: SOURCES.slice(),
    LOST_REASONS: LOST_REASONS.slice(),
    ymd: ymd
  };
})(typeof window !== 'undefined' ? window : this);
