'use strict';
// Permet `node --test tests/` (Node ≥ 21 traite l'argument comme un fichier : il résout ce index.js).
// `node --test` sans argument trouve aussi directement tests/*.test.js.
require('./store.test.js');
