**Format des réponses**
- Commencer chaque réponse par une ligne `🧠 <niveau> — <raison concise>`, où `<niveau>` est l'effort de raisonnement courant (`none`, `low`, `high` ou `max`) et `<raison>` une justification en quelques mots.
- Exemple : `🧠 low — modification simple de documentation.`

**Flux de fin de tâche et boutons de validation**
- À la fin d'une réponse où du code a été modifié, proposer un choix via l'outil `question` uniquement si une action de fin est pertinente (tester, committer, pousser, déployer, publier). Ne pas poser de question pour une discussion ou une lecture.
- Adapter les boutons : correction/UI/doc → `Fin patch`, `Tester localement`, `Rien` ; nouvelle fonctionnalité → `Fin minor` (déploie sur GitHub Pages) ou `Publier minor` (release zip en plus) ; rupture → `Fin major`. Toujours inclure `Rien pour le moment` et pré-remplir le message de commit dans la description.
- Ne lancer aucune action de fin sans validation explicite par clic ou texte.
- Script dédié : `scripts/finish.sh <none|patch|minor|major|X.Y.Z> "<message>" [--preview] [--publish] [--no-push] [--strict]`. Enchaîne bump `package.json` + cache `public/sw.js`, `npm test`, `npm run build`, commit, push et vérification du workflow GitHub Pages. Le push sur `main` déploie automatiquement le site sur `https://activa73.github.io/ev-data-viewer/` via `.github/workflows/deploy.yml`.
- Tests seuls : `npm test` ; build seul : `npm run build` ; aperçu local : `npm run preview -- --host 127.0.0.1 --port 4173`.
- Bump : `patch` = correction/UI/doc ; `minor` = nouvelle fonctionnalité rétrocompatible ; `major` = rupture ou refonte ; `none` = pas de changement de version.
