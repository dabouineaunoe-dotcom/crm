# Kirving CRM

CRM commercial de **Kirving**, façon Trello : un pipeline d'affaires en colonnes où l'on glisse les cartes, avec fiches entreprises et contacts, journal d'activités et tâches, tableau de bord et réglages. Interface en français, style Trello habillé aux couleurs de Kirving : photos de montagne en fond de tableau, listes et cartes arrondies, Montserrat / Inter, bleu et orange.

## Fonctionnalités

- **Pipeline** glisser-déposer (souris, tactile, clavier `Alt+flèches`), colonnes personnalisables (nom, couleur, type en cours / gagné / perdu, probabilité, limite WIP), ajout rapide, filtres (responsable, étiquette, offre, en retard, mes affaires, archivées), totaux et montants pondérés par colonne.
- **Fiche affaire** : montant, probabilité, date de clôture, responsable, priorité, offre, source, entreprise, contact, étiquettes, description, checklist, journal (notes, appels, e-mails, réunions, tâches), gagné / perdu avec raison, dupliquer, archiver.
- **Entreprises** et **contacts** : tableaux triables, recherche, tiroir d'édition avec affaires et activités liées.
- **Activités** : tâches groupées (en retard, aujourd'hui, 7 jours, plus tard, sans échéance) et journal.
- **Tableau de bord** : pipeline ouvert et pondéré, gagné du mois et de l'année, taux de transformation, cycle moyen, entonnoir, CA mensuel sur 12 mois, répartition par offre et par commercial, raisons de perte.
- **Réglages** : équipe, étiquettes, étapes, export / import JSON, export CSV des affaires, suppression des données d'exemple.
- **Fonds de tableau façon Trello** : photos Kirving (Sommet, Cimes, Lac, Le K, Myosotis) ou aplats, au choix dans les Réglages.
- Recherche globale `Ctrl K`, annulation `Ctrl Z`, raccourcis (`N`, `/`, `?`), thème clair et sombre.

## Lancer

Aucune dépendance, aucun build.

```bash
python3 -m http.server 8000
```

Puis ouvrir http://localhost:8000. Au premier lancement, choisir **Créer le pipeline Kirving** (vide) ou **Charger des données d'exemple**.

On peut aussi le publier tel quel avec GitHub Pages (Settings → Pages → branche `main`, dossier `/`).

## Stockage

| Contexte | Où vont les données |
|---|---|
| Artefact claude.ai | Base partagée de l'artefact (capacité `db`) : toute l'équipe voit les mêmes données en direct. |
| GitHub Pages / local | `localStorage` du navigateur (clé `kirving-crm-v1`), synchronisé entre onglets. Utiliser l'export JSON pour sauvegarder ou transférer. |

## Structure

```
index.html        coque, sprite d'icônes, gabarits
assets/           photos Kirving des fonds de tableau (+ miniatures)
css/styles.css    feuille de style (charte Kirving, clair / sombre, responsive)
js/store.js       couche de stockage (db de l'artefact ou localStorage)
js/sample.js      pipeline par défaut et données d'exemple
js/app.js         application : vues, fiche affaire, glisser-déposer, tableau de bord…
docs/SPEC.md      spécification et contrat DOM
docs/preview.html planche de tous les composants
tests/            tests Node de la couche de stockage
tests/e2e/        tests navigateur de bout en bout (Playwright)
```

## Tests

```bash
node --test tests/
```

```bash
python3 -m http.server 8799 & node tests/e2e/app.e2e.js http://127.0.0.1:8799/
```

Les quatre fichiers `tests/e2e/app*.e2e.js` couvrent le glisser-déposer (souris et tactile), la fiche affaire, les vues, l'export / import, la lecture seule et le mode artefact simulé. Ils demandent `playwright` et Chromium.
