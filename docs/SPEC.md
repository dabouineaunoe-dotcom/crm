# Kirving CRM — spécification

CRM commercial pour **Kirving**, cabinet grenoblois de conseil et de développement IT (intégration PLM/GED Visiativ PLM / Audros, applications métiers sur mesure, IA et automatisation). L'interface est **en français**, façon **Trello** : un pipeline en colonnes où l'on glisse des cartes d'affaires, plus les fiches entreprises, contacts, activités, un tableau de bord et les réglages.

Deux cibles, **un seul code**, sans build :

1. **Artefact claude.ai** (publié depuis ces fichiers) : données partagées par l'équipe via la capacité `db` de l'artefact.
2. **Dépôt GitHub** (GitHub Pages ou ouverture locale via un petit serveur) : données dans `localStorage` du navigateur.

---

## 1. Arborescence et propriété des fichiers

```
index.html          ← Design (Fable) : coque HTML, sprite d'icônes, <template>s statiques
css/styles.css      ← Design (Fable) : toute la feuille de style
docs/preview.html   ← Design (Fable) : planche statique de TOUS les composants du §6 (QA visuelle)
js/store.js         ← Logique (Opus) : couche de stockage (db / localStorage)
js/app.js           ← Logique (Opus) : état, rendu, interactions, routes
js/*.js             ← Logique (Opus) : autres modules si utile (classic scripts, pas d'ES modules)
README.md           ← Intégration (orchestrateur)
```

- **Pas d'ES modules, pas de bundler** : `<script src="js/store.js" defer>` puis `<script src="js/app.js" defer>` (plus d'éventuels fichiers intermédiaires, dans l'ordre). Le code fonctionne servi par `python3 -m http.server`.
- Aucune librairie externe nécessaire. Polices via Google Fonts (autorisé dans l'artefact) :
  `https://fonts.googleapis.com/css2?family=Montserrat:wght@700;800&family=Inter:wght@400;500;600;700&display=swap`
- Aucune requête réseau autre que ces polices (la CSP de l'artefact bloque le reste).

**Le contrat DOM du §6 est la frontière entre design et logique.** Le JS produit exactement ces classes/attributs ; le CSS ne stylise que ces classes. Rien d'autre ne doit être supposé de part et d'autre.

---

## 2. Domaine métier Kirving

- **Offres** (champ `offer`) : `PLM/GED (Audros)`, `Applications métiers`, `IA & automatisation`, `TMA & support`, `Formation`, `Conseil`.
- **Sources** (champ `source`) : `Client existant`, `Partenaire Visiativ`, `Bouche-à-oreille`, `Salon`, `Site web`, `Prospection`.
- **Étapes par défaut du pipeline** (créées à la demande, jamais au chargement) :

| Étape | kind | probabilité par défaut | couleur |
|---|---|---|---|
| Prospect | open | 10 | slate |
| Qualification | open | 25 | blue |
| Proposition envoyée | open | 50 | sky |
| Négociation | open | 75 | orange |
| Gagné | won | 100 | green |
| Perdu | lost | 0 | red |

- **Étiquettes par défaut** : `Audros V2026` (#3172E1), `Stratégique` (#F46617), `Récurrent` (#0F9D58), `Appel d'offres` (#232931), `Urgent` (#D93025), `Partenaire` (#0E9AA7).
- Montants en **€ HT**, formatés `Intl.NumberFormat('fr-FR',{style:'currency',currency:'EUR',maximumFractionDigits:0})` → « 15 675 € ». Dates `fr-FR` (« 12 janv. 2027 »). « Aujourd'hui » = date locale, jamais `toISOString()` pour une date seule ; une chaîne `YYYY-MM-DD` se parse en local (`new Date(y, m-1, d)`).

---

## 3. Modèle de données

Une collection par type, **un document par élément** (jamais une liste entière dans un document). Ids générés côté client : `Date.now().toString(36)+Math.random().toString(36).slice(2,8)` (caractères autorisés par la grammaire db). Tous les documents ont `createdAt` et `updatedAt` (ISO, horodatés à l'écriture) et facultativement `sample: true` (données d'exemple).

**stages** `{ id, name, order:number, color:'slate'|'blue'|'sky'|'orange'|'ink'|'teal'|'green'|'red', kind:'open'|'won'|'lost', probability:number, wipLimit:number|null }`

**deals** `{ id, title, stageId, order:number (flottant, tri dans la colonne), companyId|null, contactId|null, amount:number, probability:number|null (null = celle de l'étape), closeDate:'YYYY-MM-DD'|'' , ownerId|null, labels:string[], offer:string, source:string, priority:'low'|'normal'|'high', description:string, checklist:[{id,text,done}], archived:boolean, wonAt:ISO|null, lostAt:ISO|null, lostReason:string }`

**companies** `{ id, name, status:'prospect'|'client'|'partenaire'|'inactif', sector, city, website, size:'1-10'|'11-50'|'51-250'|'251-1000'|'1000+'|'' , notes }`

**contacts** `{ id, firstName, lastName, role, companyId|null, email, phone, notes }`

**activities** `{ id, type:'note'|'appel'|'email'|'reunion'|'tache', text, dealId|null, companyId|null, contactId|null, dueDate:'YYYY-MM-DD'|'' , done:boolean, authorId|null }`

**labels** `{ id, name, color:'#rrggbb' }`

**members** (l'équipe commerciale) `{ id, name, initials, color:'#rrggbb' }`

Préférences propres au navigateur (localStorage, clé `kirving-crm-prefs`, try/catch) : `meId` (« Je suis… »), filtres du pipeline, dernière vue. Jamais des données métier.

Règles :
- Passer une affaire dans une colonne `won` pose `wonAt` (et efface `lostAt`) ; `lost` ouvre un dialogue « Raison de la perte » (Prix, Concurrent, Pas de budget, Projet abandonné, Sans suite, Autre) puis pose `lostAt` + `lostReason` ; revenir en `open` efface les deux.
- Probabilité effective = `deal.probability ?? stage.probability`. Montant pondéré = `amount × proba / 100`.
- Supprimer une entreprise ne supprime pas ses affaires/contacts : leurs `companyId` passent à `null` (après confirmation qui l'annonce).
- Supprimer une colonne : seulement si vide (sinon proposer de déplacer ses cartes vers une autre colonne).

---

## 4. Couche de stockage (`js/store.js`) — expose `window.Store`

```js
Store.init()            // → Promise<{mode:'db'|'local', readOnly:boolean}>
Store.all(coll)         // → tableau (copies non gelées) des docs de la collection, en mémoire
Store.get(coll, id)     // → doc | undefined
Store.put(coll, doc)    // crée/remplace (set) ; pose createdAt si absent, updatedAt toujours ; → Promise
Store.patch(coll, id, partial) // fusion locale puis écriture du doc complet ; → Promise
Store.remove(coll, id)  // → Promise
Store.on(fn)            // fn({coll, ids, source:'local'|'remote'}) à chaque changement ; renvoie un unsubscribe
Store.status            // {mode, ready:boolean, readOnly, stale:boolean, error:string|null}
Store.onStatus(fn)
Store.exportJSON()      // {version:1, exportedAt, stages:[...], deals:[...], ...}
Store.importJSON(obj, {replace:boolean}) // → Promise
Store.COLLECTIONS = ['stages','deals','companies','contacts','activities','labels','members']
```

### Mode db (artefact)
- Si `window.claude?.use` existe : `const db = await claude.use('db')`. Pendant l'attente, l'UI montre le squelette de chargement. Si `null` (ou toujours rien après 20 s) → mode `local` avec bannière « Données enregistrées dans ce navigateur uniquement ».
- `const user = await claude.use('user')` (peut être `null`) ; `await user?.can('data.write')` === `false` → `readOnly: true` (bannière « Lecture seule », contrôles d'édition désactivés). Si une écriture rejette `invalid_argument` sans raison de forme → passer en lecture seule pour la visite.
- **Une seule souscription par collection**, ouverte une fois dans `init()` : `db.collection(c).onSnapshot(next, err)`. Garder la carte en mémoire à jour avec `snap.docChanges()` (ou reconstruire depuis `snap.docs`), `data()` est gelé : cloner. `ready` = toutes les collections ont livré un snapshot `metadata.fromCache === false`.
- Minuteur de 10 s au démarrage : s'il expire avant `ready`, `stale = true` → bannière « Connexion lente : les données affichées peuvent ne pas être à jour ». Effacé par le premier snapshot non-cache ou par une erreur.
- Erreur terminale d'un listener (`revoked`, `unavailable`, …) → `status.error`, bannière, pas de resouscription en boucle.
- Écritures : `db.collection(c).doc(id).set(body)` / `.delete()`. **Une écriture à la fois par document** : file d'attente par `coll/id` ; si plusieurs patchs arrivent pendant une écriture, ne garder que le dernier état. Mise à jour optimiste de la mémoire immédiatement, puis notification `Store.on`. `unavailable` → une seule nouvelle tentative après 300–800 ms aléatoires ; `quota_exceeded` → toast d'erreur explicite.
- **Jamais d'écriture automatique au chargement** (pas de seed). Le pipeline par défaut et les exemples ne sont créés que sur clic, et seulement une fois `ready` (snapshot non-cache).

### Mode local (GitHub / hors artefact)
- Clé `kirving-crm-v1` → `{stages:{id:doc}, deals:{...}, ...}`. Lecture au `init`, écriture (debounce 150 ms) après chaque mutation, try/catch (si indisponible : mémoire seule + bannière).
- Événement `storage` : recharger et notifier (`source:'remote'`) pour la synchro entre onglets.

---

## 5. Fonctionnalités (vues routées sur le hash)

Routes : `#pipeline` (défaut), `#entreprises`, `#contacts`, `#activites`, `#tableau-de-bord`, `#reglages`. Lecture au chargement et sur `hashchange` ; seul un `#nom` simple (pas de `#/x`, pas de query). La fiche affaire ouverte n'est **pas** dans le hash (état interne).

### 5.1 Pipeline (vue principale — c'est « l'image » de la page)
- En-tête : titre « Pipeline », 3 indicateurs (pipeline ouvert, pondéré, gagné ce mois), barre d'outils : recherche texte (titre, entreprise, contact), filtres responsable (select), étiquette (select), offre (select), bascule « En retard », bascule « Mes affaires » (si meId), bascule « Archivées ». Filtres mémorisés dans les prefs.
- Colonnes = étapes triées par `order`. En-tête de colonne : pastille couleur, nom, nombre de cartes, total € et total pondéré ; dépassement WIP signalé. Menu de colonne (popover) : Renommer, Couleur, Type (en cours/gagné/perdu), Probabilité, Limite WIP, Déplacer à gauche/droite, Supprimer.
- Cartes : étiquettes, titre, entreprise, montant, date de clôture (`is-overdue` si passée et affaire ouverte, `is-soon` si ≤ 7 jours), progression checklist, nombre d'activités, avatar du responsable, drapeau de priorité haute.
- **Glisser-déposer** au pointeur (Pointer Events, souris + tactile + stylet ; appui long 200 ms au tactile pour ne pas bloquer le défilement) : fantôme flottant `.drag-ghost` suivant le pointeur, emplacement `.card-placeholder` à la position d'insertion, colonne cible `.is-drop-target`, défilement automatique horizontal du tableau près des bords et vertical dans la colonne. Au lâcher : nouvel `order` = milieu des voisins (renuméroter la colonne si l'écart < 1e-6), `stageId` changé, règles won/lost du §3. Échap annule.
- Clavier : carte focalisable (Tab), Entrée ouvre la fiche, `Alt+←/→` déplace vers l'étape voisine, `Alt+↑/↓` dans la colonne. Raccourcis globaux : `N` nouvelle affaire, `/` ou `Ctrl/Cmd+K` recherche, `Ctrl/Cmd+Z` annuler, `Échap` fermer, `?` aide des raccourcis (dialogue). Ignorés quand le focus est dans un champ.
- Ajout rapide en bas de colonne (`+ Ajouter une affaire` → textarea, Entrée valide et garde le formulaire ouvert, Échap ferme). Bouton « Nouvelle affaire » en haut : crée dans la 1re colonne `open` et ouvre la fiche.
- `+ Ajouter une colonne` en fin de tableau (nom inline).
- Avant création du pipeline : **état vide d'accueil** (`.onboard`) avec « Créer le pipeline Kirving » (étapes + étiquettes par défaut + membre « Moi » à renommer) et « Charger des données d'exemple » (pipeline + ~6 entreprises, ~9 contacts, ~14 affaires réparties, ~15 activités, toutes `sample:true`, réalistes pour Kirving : industriels de la région Auvergne-Rhône-Alpes, sujets PLM/Audros, applis métiers, IA ; noms d'entreprises fictifs plausibles, téléphones en `04 76 00 00 xx`, e-mails en `@exemple.fr`). Ligne discrète « Données d'exemple » visible tant qu'il existe des docs `sample`.

### 5.2 Fiche affaire (dialogue façon Trello)
- Colonne principale : titre éditable (textarea autosize), fil d'Ariane « Pipeline › étape », description (textarea, enregistrée au blur / 600 ms d'inactivité), checklist (ajout, cocher, éditer au double-clic, supprimer, barre de progression), journal d'activité : compositeur à onglets Note / Appel / E-mail / Réunion / Tâche (tâche = date d'échéance + case faite), puis chronologie décroissante (auteur, type, date relative « il y a 2 h », texte en `white-space: pre-wrap`, supprimer sa ligne).
- Colonne latérale : Étape (select), Montant, Probabilité (placeholder = celle de l'étape), Date de clôture, Responsable, Priorité, Offre, Source, Entreprise (select + « Nouvelle entreprise… » qui ouvre un mini-formulaire inline), Contact (filtré sur l'entreprise + « Nouveau contact… »), Étiquettes (bascules), puis actions : Marquer gagné / perdu, Dupliquer, Archiver/Désarchiver, Copier le résumé (presse-papiers, dans le handler de clic, try/catch), Supprimer (confirmation in-page).
- Enregistrement automatique champ par champ (pas de bouton Enregistrer) ; indicateur discret « Enregistré ».
- Lien « Ouvrir l'entreprise » → tiroir entreprise.

### 5.3 Entreprises
- Tableau triable (clic sur en-tête) : Nom, Statut, Secteur, Ville, Affaires ouvertes, Pipeline ouvert €, CA gagné €. Recherche + filtre statut. Bouton « Nouvelle entreprise ».
- Clic/Entrée sur une ligne → **tiroir** (`.modal-drawer`) : champs éditables, liste des contacts (ajouter), affaires (ouvrir la fiche), activités récentes + compositeur rapide, supprimer.

### 5.4 Contacts
- Tableau : Nom, Fonction, Entreprise, E-mail, Téléphone, Dernière activité. Recherche. Tiroir d'édition (e-mail et téléphone aussi affichés en texte, avec bouton Copier ; pas de `mailto:` comme seule voie).

### 5.5 Activités
- « À faire » : tâches non faites groupées **En retard / Aujourd'hui / 7 prochains jours / Plus tard / Sans échéance**, case à cocher, lien vers l'affaire ou l'entreprise, responsable. Filtre « Mes tâches » / tout le monde, filtre type.
- « Journal » : 30 dernières activités non-tâches.
- Ajout d'une tâche autonome (texte, échéance, affaire liée facultative).

### 5.6 Tableau de bord
- Chiffres clés (`.stat`) : Pipeline ouvert, Pondéré, Gagné ce mois, Gagné cette année, Taux de transformation (gagnées / (gagnées+perdues) sur 12 mois), Cycle moyen (jours entre createdAt et wonAt), Affaires en retard.
- Panneaux : entonnoir par étape ouverte (barres HTML % largeur, montant + nombre), CA gagné par mois sur 12 mois (colonnes HTML hauteur %), répartition par offre (barres), par responsable (barres pipeline vs gagné), « À conclure ce mois » (top 6 par montant), raisons de perte.
- Titre de la vue = le constat principal, généré (ex. « 245 000 € en jeu, dont 98 000 € pondérés »).

### 5.7 Réglages
- Équipe (membres : nom, initiales, couleur ; « Je suis » = meId local), Étiquettes (nom, couleur), Étapes (même édition que le menu de colonne, en liste réordonnable par boutons ↑↓).
- Données : Exporter JSON (bouton Copier + « Télécharger » via capacité `downloads` si `await claude.use('downloads')` non nul, sinon via lien Blob en mode local), Exporter les affaires en CSV (`;`, UTF-8 avec BOM), Importer JSON (input file, choix fusionner/remplacer, confirmation), Supprimer les données d'exemple, Mode de stockage affiché.

### 5.8 Transversal
- **Recherche globale** (palette `Ctrl/Cmd+K`) : affaires, entreprises, contacts ; flèches + Entrée.
- **Annuler** : toute suppression, archivage, déplacement de carte ou changement d'étape pousse une entrée sur une pile d'annulation (20 max) ; toast avec bouton « Annuler » 6 s ; `Ctrl/Cmd+Z`.
- **Toasts** et **bannières** (§6).
- **Dialogue de confirmation** in-page (jamais `alert/confirm/prompt`, interdits dans l'artefact).
- **Thème** : la page suit `data-theme="dark"|"light"` posé sur `<html>` par l'hôte, sinon `prefers-color-scheme`. Aucun bouton de thème.
- **Hot reload de l'artefact** : `window.claude?.hot?.snapshot(()=>({view, openDealId, openDrawer, drafts}))` et démarrage via `window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {})` pour rouvrir la fiche et restaurer les brouillons non envoyés (compositeur, ajout rapide).
- **Sécurité** : toute valeur issue des données passe par `textContent` ou par `esc()` (échappe `& < > " '`) avant d'entrer dans une chaîne HTML, attributs compris. Les URL de site web ne deviennent des liens que si elles commencent par `https://` (`<a href target="_blank" rel="noopener">`).
- **Accessibilité** : cibles ≥ 44 px sur tactile, focus visible, `aria-label` sur les boutons-icônes, dialogues `role="dialog" aria-modal="true"` avec piège de focus et retour du focus, `aria-live` pour les toasts.
- **Responsive** : aucun défilement horizontal de page à 360 px. Le tableau du pipeline défile horizontalement lui-même avec `scroll-snap` sur mobile (colonnes ~86vw).
- **Performance** : rendu par vue ; le pipeline se re-rend par colonne touchée quand c'est possible ; ne jamais reconstruire un champ focalisé (la fiche ouverte se met à jour champ par champ et ignore le champ qui a le focus).

---

## 6. Contrat DOM (classes partagées par le CSS et le JS)

### 6.1 Coque statique (`index.html`, écrite par le design)

```html
<body>
<svg class="sprite" aria-hidden="true" style="display:none"> <symbol id="i-…">…</symbol> … </svg>
<div class="app" id="app" data-view="pipeline">
  <header class="topbar">
    <div class="brandband" aria-hidden="true"></div>              <!-- bandeau bleu 60 % / orange 40 % -->
    <div class="topbar-in">
      <a class="logo" href="#pipeline">KIRVING<span class="logo-dot">.</span><span class="logo-app">CRM</span></a>
      <nav class="nav" id="nav" aria-label="Sections">
        <a class="nav-link" href="#pipeline" data-view="pipeline"><svg class="icon"><use href="#i-board"/></svg><span>Pipeline</span></a>
        <a class="nav-link" href="#entreprises" data-view="entreprises">… Entreprises</a>
        <a class="nav-link" href="#contacts" data-view="contacts">… Contacts</a>
        <a class="nav-link" href="#activites" data-view="activites">… Activités</a>
        <a class="nav-link" href="#tableau-de-bord" data-view="tableau-de-bord">… Tableau de bord</a>
        <a class="nav-link" href="#reglages" data-view="reglages">… Réglages</a>
      </nav>
      <div class="topbar-tools">
        <button class="search-trigger" id="searchBtn" type="button"><svg class="icon"><use href="#i-search"/></svg><span>Rechercher</span><kbd class="kbd">Ctrl K</kbd></button>
        <span class="sync" id="sync" data-state="loading"><span class="sync-dot"></span><span class="sync-label">Connexion…</span></span>
        <claude-people></claude-people><claude-share></claude-share>
        <button class="btn btn-primary" id="newDealBtn" type="button"><svg class="icon"><use href="#i-plus"/></svg><span>Nouvelle affaire</span></button>
      </div>
    </div>
  </header>
  <div class="banners" id="banners"></div>
  <main class="main" id="main">
    <section class="view view-pipeline"   id="view-pipeline"   data-view="pipeline"></section>
    <section class="view view-companies"  id="view-entreprises" data-view="entreprises" hidden></section>
    <section class="view view-contacts"   id="view-contacts"   data-view="contacts" hidden></section>
    <section class="view view-activities" id="view-activites"  data-view="activites" hidden></section>
    <section class="view view-dashboard"  id="view-tableau-de-bord" data-view="tableau-de-bord" hidden></section>
    <section class="view view-settings"   id="view-reglages"   data-view="reglages" hidden></section>
  </main>
  <div class="toasts" id="toasts" aria-live="polite"></div>
  <div class="layer" id="layer"></div>   <!-- dialogues, tiroirs, palette, popovers -->
</div>
<template id="tpl-onboard"> … illustration SVG + textes, boutons [data-action="create-pipeline"] et [data-action="load-sample"] … </template>
<template id="tpl-loading"> … squelette du tableau … </template>
<script src="js/store.js" defer></script>
<script src="js/app.js" defer></script>
</body>
```

Le JS active la vue : `section.hidden = false` pour la bonne, `true` pour les autres ; `#app[data-view]` mis à jour ; `.nav-link[aria-current="page"]` sur le lien actif. `#sync[data-state]` ∈ `loading | db | local | readonly | stale | error`, libellé : « Connexion… », « Partagé · à jour », « Ce navigateur », « Lecture seule », « Hors ligne ? », « Erreur ».

**Icônes du sprite** (toutes en `viewBox="0 0 24 24"`, trait `currentColor` 1.75, sans remplissage, `stroke-linecap/linejoin: round`) :
`i-board i-building i-user i-users i-activity i-chart i-settings i-search i-plus i-more i-close i-check i-calendar i-clock i-note i-phone i-mail i-meeting i-task i-euro i-flag i-tag i-archive i-trash i-copy i-download i-upload i-undo i-chevron-left i-chevron-right i-chevron-down i-arrow-up i-arrow-down i-link i-filter i-grip i-checklist i-comment i-trophy i-x-circle i-keyboard`
Usage JS : `<svg class="icon" aria-hidden="true"><use href="#i-xxx"/></svg>`.

### 6.2 Primitives
- Boutons : `.btn` + `.btn-primary | .btn-ghost | .btn-danger | .btn-sm` ; `.icon-btn` (carré, `aria-label`) ; `.chip[aria-pressed]` (bascule de filtre) ; `.link-btn` (bouton qui ressemble à un lien).
- Champs : `.input` (input/textarea), `.select`, `textarea.input.autosize`, `.field > .field-label + (input|select|…) + .field-hint` ; `.field-row` (2 champs côte à côte, passe en colonne < 600 px) ; `.seg > .seg-btn[aria-pressed]` (contrôle segmenté).
- Données : `.avatar` (`style="--av:#hex"`, initiales ; `.avatar-sm`, `.avatar-lg`), `.label` (`style="--label:#hex"` ; dans le picker : `button.label`, `.is-on`), `.status[data-status="prospect|client|partenaire|inactif"]`, `.badge`, `.kbd`, `.muted`, `.money` (chiffres tabulaires), `.prio[data-prio="high|normal|low"]`.
- Couleurs d'étape : le JS pose `style="--stage: var(--st-<color>)"` ; le CSS définit `--st-slate --st-blue --st-sky --st-orange --st-ink --st-teal --st-green --st-red` (thèmes clair et sombre).
- `.sample-note` : petite ligne « Données d'exemple — [Supprimer] ».
- `.skeleton` : bloc animé de chargement (animation coupée sous `prefers-reduced-motion`).

### 6.3 En-tête de vue
```html
<div class="view-head">
  <div class="view-titles"><h1 class="view-title">Pipeline</h1><p class="view-sub">…</p></div>
  <div class="view-kpis"><div class="kpi"><span class="kpi-label">Pipeline ouvert</span><strong class="kpi-value money">245 000 €</strong></div>…</div>
  <div class="toolbar"><label class="search-field"><svg class="icon"><use href="#i-search"/></svg><input class="input" type="search" id="pipeSearch" placeholder="Filtrer les affaires"></label><select class="select" id="fOwner">…</select> … <button class="chip" aria-pressed="false" id="fLate">En retard</button></div>
</div>
```

### 6.4 Pipeline
```html
<div class="board" id="board">           <!-- .is-loading pendant le chargement -->
  <section class="column" data-stage-id="…" data-kind="open|won|lost" style="--stage:var(--st-blue)">
    <header class="column-head">
      <span class="column-dot"></span>
      <h2 class="column-title">Qualification</h2>
      <span class="column-count">4</span>
      <button class="icon-btn column-menu-btn" aria-label="Options de la colonne Qualification"><svg class="icon"><use href="#i-more"/></svg></button>
      <div class="column-sum"><strong class="money">120 000 €</strong><span class="muted">pondéré 30 000 €</span></div>
      <div class="column-wip is-over">5 / 4</div>          <!-- seulement si wipLimit -->
    </header>
    <div class="column-body">
      <article class="card" tabindex="0" data-deal-id="…" data-prio="high" aria-label="…">
        <div class="card-labels"><span class="label" style="--label:#3172e1">Audros V2026</span></div>
        <h3 class="card-title">Migration Audros V2026</h3>
        <div class="card-company"><svg class="icon"><use href="#i-building"/></svg>Alpes Mécanique</div>
        <div class="card-meta">
          <span class="card-amount money">45 000 €</span>
          <span class="card-date is-overdue"><svg class="icon"><use href="#i-calendar"/></svg>12 janv.</span>
          <span class="card-check is-done"><svg class="icon"><use href="#i-checklist"/></svg>3/5</span>
          <span class="card-notes"><svg class="icon"><use href="#i-comment"/></svg>2</span>
          <span class="card-flag" title="Priorité haute"><svg class="icon"><use href="#i-flag"/></svg></span>
          <span class="avatar avatar-sm" style="--av:#3172e1" title="Noé D.">ND</span>
        </div>
      </article>
      <div class="column-empty">Déposez une affaire ici</div>   <!-- si colonne vide -->
    </div>
    <footer class="column-foot">
      <button class="add-card" type="button"><svg class="icon"><use href="#i-plus"/></svg>Ajouter une affaire</button>
      <!-- ou, ouvert : -->
      <form class="quick-add"><textarea class="input autosize" placeholder="Titre de l'affaire"></textarea><div class="quick-add-actions"><button class="btn btn-primary btn-sm">Ajouter</button><button class="icon-btn" type="button" aria-label="Annuler">…i-close…</button></div></form>
    </footer>
  </section>
  <div class="add-column"><button class="add-column-btn">+ Ajouter une colonne</button><!-- ou form.quick-add --></div>
</div>
```
États de glisser : `body.is-dragging`, `.card.is-dragging` (la carte source, estompée), `.drag-ghost` (clone `position:fixed`, légèrement incliné, ajouté dans `body`), `.card-placeholder` (emplacement, hauteur = carte), `.column.is-drop-target`. `.card.is-archived` en vue archivées. `.card.is-flash` (brève mise en évidence après création/déplacement, coupée sous reduced-motion).

### 6.5 Calques (`#layer`)
```html
<div class="backdrop" data-close></div>
<div class="modal modal-deal" role="dialog" aria-modal="true" aria-labelledby="mTitle">
  <header class="modal-head">
    <div class="modal-crumb">Pipeline <svg class="icon"><use href="#i-chevron-right"/></svg> <span>Qualification</span></div>
    <textarea class="title-input autosize" id="mTitle" rows="1"></textarea>
    <span class="saved" data-on="true">Enregistré</span>
    <button class="icon-btn modal-close" data-close aria-label="Fermer">…i-close…</button>
  </header>
  <div class="modal-body">
    <div class="modal-main">
      <section class="block"><h3 class="block-title"><svg class="icon">…</svg>Description</h3><textarea class="input autosize" …></textarea></section>
      <section class="block block-checklist">
        <h3 class="block-title">Checklist <span class="muted">3/5</span></h3>
        <div class="progress"><span style="width:60%"></span></div>
        <ul class="checklist"><li class="check-item is-done"><input type="checkbox" checked id="…"><label class="check-text" for="…">…</label><button class="icon-btn" aria-label="Supprimer">…</button></li></ul>
        <form class="check-add"><input class="input" placeholder="Ajouter un élément"><button class="btn btn-sm">Ajouter</button></form>
      </section>
      <section class="block block-activity">
        <h3 class="block-title">Activité</h3>
        <div class="composer">
          <div class="seg"><button class="seg-btn" aria-pressed="true" data-type="note">…i-note… Note</button>…appel / email / reunion / tache</div>
          <textarea class="input autosize"></textarea>
          <div class="composer-actions"><input class="input" type="date"><button class="btn btn-primary btn-sm">Ajouter</button></div>
        </div>
        <ol class="timeline">
          <li class="tl-item" data-type="appel"><span class="tl-icon"><svg class="icon"><use href="#i-phone"/></svg></span>
            <div class="tl-body"><div class="tl-head"><strong>Noé D.</strong><span class="tl-type">Appel</span><time class="muted">il y a 2 h</time><button class="icon-btn tl-del" aria-label="Supprimer">…</button></div><p class="tl-text">…</p></div></li>
        </ol>
      </section>
    </div>
    <aside class="modal-side">
      <div class="field">…</div> …
      <div class="field"><span class="field-label">Étiquettes</span><div class="label-picker"><button class="label is-on" aria-pressed="true" style="--label:#f46617">Stratégique</button>…</div></div>
      <div class="side-actions"><button class="btn btn-won">…i-trophy… Gagné</button><button class="btn btn-lost">…i-x-circle… Perdu</button><button class="btn btn-ghost">Dupliquer</button><button class="btn btn-ghost">Archiver</button><button class="btn btn-ghost">Copier le résumé</button><button class="btn btn-danger">Supprimer</button></div>
    </aside>
  </div>
</div>
```
- Tiroir entreprise / contact : `.modal.modal-drawer` (collé à droite, pleine hauteur ; plein écran sur mobile) avec `.modal-head`, `.modal-body` (une seule colonne : `.block`s), `.mini-list > li.mini-item` (lignes cliquables : titre + `.muted` + montant).
- Confirmation / petit formulaire : `.modal.modal-confirm` → `.modal-head > h2.modal-title`, `.modal-text`, `.modal-actions` (boutons à droite).
- Palette : `.modal.modal-palette` → `input.palette-input`, `ul.palette-list[role=listbox] > li.palette-item[role=option][aria-selected] > span.palette-kind (« Affaire »…) + span.palette-title + span.palette-sub`, `.palette-empty`.
- Aide raccourcis : `.modal.modal-confirm` avec `dl.shortcuts > dt (kbd…) + dd`.
- Popover (menu de colonne, choix de couleur) : `.popover` positionné en `fixed` par le JS (`style="top:…;left:…"`), contient `.menu > button.menu-item` (+ `.menu-item.is-danger`, `hr.menu-sep`), `.swatches > button.swatch[aria-pressed] style="--sw:var(--st-blue)"`.
- Toast : `.toast` (+ `.is-error`) → `span.toast-msg` + `button.toast-action` (« Annuler »).
- Bannière : `.banner[data-tone="info|warn|error"]` → `svg.icon` + `span` + facultatif `button.link-btn`.

### 6.6 Tableaux (entreprises, contacts)
`<div class="table-wrap"><table class="table stack"><thead><tr><th><button class="th-sort" aria-sort="ascending">Nom</button></th>…</tr></thead><tbody><tr class="row-link" tabindex="0" data-id="…"><td><strong>…</strong></td><td><span class="status" data-status="client">Client</span></td><td class="num money">…</td></tr></tbody></table></div>`
Sur mobile (< 600 px) la classe `.stack` empile les cellules ; le JS pose `data-l` (libellé de colonne) sur chaque `td`.

### 6.7 Activités
`.agenda > .agenda-group > h2.agenda-title (+ span.badge) + ul.tasks > li.task[data-type][data-done] > input.task-check[type=checkbox] + .task-body > (.task-text + .task-meta > (a.task-link | span) + time.task-due[.is-overdue] + .avatar.avatar-sm)` ; journal : `ol.timeline` (même composant que la fiche).

### 6.8 Tableau de bord
`.dash` (grille) ; `.stats > .stat > span.stat-label + strong.stat-value + span.stat-note` ; `.panel > h2.panel-title + …` ;
barres : `.bars > .bar-row > span.bar-label + .bar-track > span.bar-fill[style="width:62%;--bar:var(--st-blue)"] + span.bar-value` ;
colonnes mensuelles : `.cols > .col > span.col-val + .col-track > span.col-fill[style="height:40%"] + span.col-lab` (le mois courant a `.is-current`) ;
liste : `.mini-list` (comme le tiroir).

### 6.9 Réglages
`.settings > .panel` ; listes éditables `.edit-list > li.edit-row > (input.swatch-input[type=color] | span.column-dot) + input.input + … + .row-actions > .icon-btn` ; `.data-actions` (rangée de boutons).

### 6.10 États vides
`.onboard` (pipeline sans étape, depuis `#tpl-onboard`) ; `.empty > svg.empty-art? + h2.empty-title + p.empty-text + .empty-actions` (listes vides, recherche sans résultat).

---

## 7. Direction artistique (design)

**Charte Kirving obligatoire** (design system officiel) :
- Fond `paper` #FFFFFF ; titres, logo, filets `ink` #232931 ; texte `ink-soft` #393E46 ; discret `muted` #64748B ; séparateurs `rule` #E3E8EF ; filet clair `hairline` #F2F6FA ; fonds de carte/colonne `mist` #F4F7FC ; nuit `night` #232931, texte sur nuit `night-text` #C9D3E3.
- **Bleu** #3172E1 (texte bleu : #007BC7) et **orange** #F46617 vont **ensemble** : bandeau en haut 60 % bleu / 40 % orange ; dans une série, le dernier élément en orange. **Orange jamais en texte sous 32 px** (aplats, pastilles, icônes, bordures OK).
- **Montserrat ExtraBold 800** : titres, chiffres clés, montants mis en avant, logo `KIRVING` suivi d'un **point orange**. **Inter** 400–700 pour tout le reste. Deux familles, pas plus.
- **Angles vifs** (radius 0 ; 2 px toléré pour champs et cartes si nécessaire au rendu) ; **pas de dégradés** ; ombre réservée aux éléments flottants (fantôme de glisser, dialogues, popovers).
- Pas d'emoji, pas d'icônes décoratives : les icônes servent la fonction.
- Thème sombre = même idée la nuit : fond `night` #232931 / surfaces légèrement plus claires (#2B323C, #343C47), texte #E8EDF4 / `night-text`, bleu et orange conservés.

Ambiance : un outil d'équipe sobre et premium, dense mais respirant, très lisible — un « Trello » au cordeau à la grenobloise. Le **tableau de colonnes est l'image** de la page (pas de héros, pas de photo). Les montants en Montserrat donnent du caractère aux cartes. L'état vide d'accueil mérite une vraie illustration SVG sobre (montagnes / colonnes de pipeline au trait, bleu+orange+ink), cohérente avec la signature « cabinet grenoblois ».

Contraintes techniques du CSS : variables sur `:root` avec `light-dark()` + `:root[data-theme=light|dark]{color-scheme:…}` ; `*{box-sizing:border-box;min-width:0}` ; `html,body{height:100%}` (app une page) ; corps 15–16 px, rien sous 13 px ; cibles 44 px sur `(pointer:coarse)` ; focus visible (anneau bleu 2 px) ; `prefers-reduced-motion` coupe animations et transitions ; aucun défilement horizontal de page à 360 px ; table `.stack` (cf. règles du guide) ; `font-variant-numeric: tabular-nums` sur `.money`.

---

### 7.1 Version 2 : « Trello × Kirving »

À la demande du client, le style évolue vers Trello, sur l'univers Kirving : la règle « angles vifs, pas d'ombres » est levée.
- `#app[data-bg]` ∈ `sommet` (défaut) `cimes` `lac` `kirving` `fleurs` (photos `assets/bg-*.jpg`) `bleu` `nuit` `ardoise` (aplats) ; préférence `bg` dans `kirving-crm-prefs`.
- La photo couvre l'écran derrière la topbar en verre sombre et le pipeline ; listes arrondies `#f1f2f4`, cartes blanches arrondies avec ombre Trello ; les autres vues ont une bande-héros photo.
- Réglages : premier panneau `.bg-picker > button.bg-option[role=radio][aria-checked][data-action=set-bg][data-bg] > span.bg-swatch + span.bg-name` (vignettes déclarées dans le CSS).
- La fiche affaire reçoit `style="--stage:…"` et `data-kind` pour sa couverture colorée.

## 8. Critères d'acceptation

1. Servi par `python3 -m http.server`, la page charge sans erreur console, affiche l'accueil, « Charger des données d'exemple » remplit tout.
2. Glisser une carte d'une colonne à l'autre (souris) la déplace, persiste après rechargement ; Ctrl+Z la ramène.
3. Lâcher en « Perdu » demande la raison ; en « Gagné » pose `wonAt` ; le tableau de bord change.
4. La fiche affaire édite chaque champ, la checklist et le journal ; tout persiste.
5. Entreprises/Contacts : création, édition, suppression, recherche, tri.
6. Activités : tâches groupées, cocher persiste.
7. Réglages : export JSON → import JSON (remplacer) restitue les mêmes données ; CSV généré.
8. 360 px de large : pas de défilement horizontal de page ; pipeline en colonnes qui défilent par snap.
9. Thèmes clair et sombre lisibles (`data-theme` sur `<html>`).
10. Aucune valeur saisie n'est interprétée comme HTML (tester un titre `<img src=x onerror=alert(1)>`).
