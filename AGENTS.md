**Format des réponses**
- Commencer chaque réponse par une ligne `🧠 <niveau> — <raison concise>`, où `<niveau>` est l'effort de raisonnement courant (`none`, `low`, `high` ou `max`) et `<raison>` une justification en quelques mots.
- Exemple : `🧠 low — modification simple de documentation.`

**Demandes ambiguës**
- Si une demande comporte deux interprétations ou approches possibles, poser **une seule** question via l'outil `question`, sous forme de QCM : 2 à 4 options concises, option recommandée en premier, avec une description courte par option. Ne pas multiplier les questions ouvertes.

**Flux de fin de tâche et boutons de validation**
- À la fin d'une réponse où du code a été modifié, proposer un choix via l'outil `question` uniquement si une action de fin est pertinente (tester, committer, pousser, déployer, publier). Ne pas poser de question pour une discussion ou une lecture.
- Adapter les boutons : correction/UI/doc → `Fin patch`, `Tester localement`, `Rien` ; nouvelle fonctionnalité → `Fin minor` (déploie sur GitHub Pages) ou `Publier minor` (release zip en plus) ; rupture → `Fin major`. Toujours inclure `Rien pour le moment` et pré-remplir le message de commit dans la description.
- Ne lancer aucune action de fin sans validation explicite par clic ou texte.
- Script dédié : `scripts/finish.sh <none|patch|minor|major|X.Y.Z> "<message>" [options]`. Enchaîne tests, bump `package.json` + cache `public/sw.js`, build, commit, push et suivi optionnel du workflow GitHub Pages. Options : `--quiet`, `--only <chemin>` (répétable ; en cas de bump, inclure aussi `package-lock.json` et `public/sw.js`), `--preview`, `--wait-pages`, `--publish`, `--no-push`, `--strict`.
- Le push sur `main` déploie automatiquement le site sur `https://activa73.github.io/ev-data-viewer/` via `.github/workflows/deploy.yml` (les commits touchant seulement `*.md`, `docs/**` ou `.gitignore` ne déclenchent pas de déploiement).
- Tests seuls : `npm test` ; vérification complète type + tests : `npm run check` ; build seul : `npm run build` ; aperçu local : `npm run preview:local` (port 5173).
- Bump : `patch` = correction/UI/doc ; `minor` = nouvelle fonctionnalité rétrocompatible ; `major` = rupture ou refonte ; `none` = pas de changement de version.

**Économie de tokens et efficacité**
- Rediriger les sorties verbeuses vers un fichier ou les tronquer (`npm run build >/tmp/build.log 2>&1 || tail -40 /tmp/build.log`, `git push ... | tail -1`).
- Préférer `npm run check` avant commit ; utiliser `scripts/finish.sh ... --quiet` pour les fins de tâche.
- Explorer avec `grep -n` ciblé et `read` borné ; ne pas relire un fichier déjà présent en contexte ni enchaîner des `sed -n` redondants.
- Limiter les vérifications navigateur aux changements UI réels ; privilégier les tests unitaires pour la logique et ne pas relancer de contrôle déjà couvert.
- Ne pas relancer `npm run build` juste après `finish.sh` (déjà exécuté) ; pour un aperçu, relancer `npm run preview:local` seulement si nécessaire.
- Node/npm/npx sont disponibles directement dans le `PATH` via `~/.local/bin` (liens vers `~/.local/opt/node/bin`).
