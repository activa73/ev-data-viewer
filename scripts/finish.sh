#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if ! command -v node >/dev/null 2>&1 && [[ -x "$HOME/.local/opt/node/bin/node" ]]; then
    export PATH="$HOME/.local/opt/node/bin:$PATH"
fi
if ! command -v node >/dev/null 2>&1; then
    echo "Node.js introuvable (attendu : PATH ou ~/.local/opt/node/bin)." >&2
    exit 1
fi

usage() {
    cat <<'EOF'
Usage: scripts/finish.sh <none|patch|minor|major|X.Y.Z> "<message>" [options]

Enchaîne la fin de tâche pour EV Data Viewer :
  1. bump éventuel de version (package.json + package-lock.json + cache du service worker) ;
  2. npm test puis npm run build (TypeScript + Vite dans dist/) ;
  3. vérification rapide du build via vite preview (--preview) ;
  4. commit avec le message fourni, puis push (déclenche le déploiement GitHub Pages) ;
  5. attente/vérification du workflow Pages et affichage de l'URL ;
  6. release GitHub optionnelle avec archive zip de dist/ (--publish).

Options :
  --preview    vérifie le build généré avec vite preview (puis arrête le serveur)
  --publish    crée/mets à jour le tag et la release GitHub avec dist/ zippé
  --no-push    ne pousse pas vers origin (pas de déploiement Pages)
  --strict     échoue si le déploiement Pages échoue ou reste bloqué
  -h, --help   affiche cette aide

Exemples :
  scripts/finish.sh none "Corrige le libellé"
  scripts/finish.sh patch "Met à jour l'interface"
  scripts/finish.sh minor "Ajoute l'export GPX" --publish
EOF
}

positionals=()
preview=0
publish=0
no_push=0
strict=0

while [[ $# -gt 0 ]]; do
    case "$1" in
        --preview)
            preview=1
            shift
            ;;
        --publish)
            publish=1
            shift
            ;;
        --no-push)
            no_push=1
            shift
            ;;
        --strict)
            strict=1
            shift
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        --*)
            echo "Option inconnue : $1" >&2
            usage
            exit 1
            ;;
        *)
            positionals+=("$1")
            shift
            ;;
    esac
done

usage_error() {
    echo "Erreur : $*" >&2
    usage
    exit 1
}

[[ ${#positionals[@]} -ge 2 ]] || usage_error "mode et message requis."
mode="${positionals[0]}"
message="${positionals[1]}"
[[ -n "$message" ]] || usage_error "message de commit vide."
[[ ${#positionals[@]} -eq 2 ]] || usage_error "trop d'arguments positionnels."

case "$mode" in
    none|patch|minor|major) ;;
    *)
        [[ "$mode" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || \
            usage_error "mode invalide : $mode (attendu none, patch, minor, major ou X.Y.Z)."
        ;;
esac
if [[ "$mode" == "none" && "$publish" -eq 1 ]]; then
    usage_error "--publish nécessite un bump de version."
fi

branch="$(git rev-parse --abbrev-ref HEAD)"
[[ "$branch" != "HEAD" ]] || usage_error "HEAD détaché : impossible de committer/pousser."

current_version="$(node -p "require('./package.json').version")"
case "$mode" in
    none)
        next_version="$current_version"
        ;;
    patch|minor|major)
        IFS='.' read -r major minor patch <<< "$current_version"
        if [[ ! "${major:-}" =~ ^[0-9]+$ || ! "${minor:-}" =~ ^[0-9]+$ || ! "${patch:-}" =~ ^[0-9]+$ ]]; then
            usage_error "package.json version non semver : $current_version"
        fi
        case "$mode" in
            patch) next_version="${major}.${minor}.$((patch + 1))" ;;
            minor) next_version="${major}.$((minor + 1)).0" ;;
            major) next_version="$((major + 1)).0.0" ;;
        esac
        ;;
    *)
        next_version="$mode"
        ;;
esac

if [[ "$mode" != "none" ]]; then
    echo "▶ Bump de version $current_version → $next_version"
    node - "$next_version" <<'NODE'
const fs = require('fs');
const next = process.argv[2];

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
pkg.version = next;
fs.writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');

if (fs.existsSync('package-lock.json')) {
  const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));
  lock.version = next;
  if (lock.packages && lock.packages['']) lock.packages[''].version = next;
  fs.writeFileSync('package-lock.json', JSON.stringify(lock, null, 2) + '\n');
}

const swPath = 'public/sw.js';
let sw = fs.readFileSync(swPath, 'utf8');
sw = sw.replace(/const CACHE_NAME = '[^']*';/, `const CACHE_NAME = 'ev-data-viewer-v${next}';`);
fs.writeFileSync(swPath, sw);
NODE
else
    echo "▶ Pas de bump (version $current_version)"
fi

echo "▶ Tests unitaires (npm test)…"
npm test

echo "▶ Build statique (npm run build)…"
npm run build
[[ -f dist/index.html ]] || { echo "Build introuvable : dist/index.html" >&2; exit 1; }

if [[ "$preview" -eq 1 ]]; then
    echo "▶ Vérification rapide via vite preview…"
    preview_log="$(mktemp)"
    npm run preview -- --host 127.0.0.1 --port 4173 >"$preview_log" 2>&1 &
    preview_pid=$!
    cleanup_preview() {
        kill "$preview_pid" >/dev/null 2>&1 || true
        wait "$preview_pid" >/dev/null 2>&1 || true
        rm -f "$preview_log"
    }
    trap cleanup_preview EXIT
    preview_ok=0
    for _ in $(seq 1 50); do
        if curl -fsS "http://127.0.0.1:4173/" >/dev/null 2>&1; then
            preview_ok=1
            break
        fi
        sleep 0.2
    done
    if [[ "$preview_ok" -ne 1 ]]; then
        echo "Erreur : aperçu local indisponible." >&2
        cat "$preview_log" >&2 || true
        cleanup_preview
        trap - EXIT
        exit 1
    fi
    cleanup_preview
    trap - EXIT
    echo "Aperçu local OK (vite preview, serveur arrêté)."
fi

if [[ -z "$(git status --porcelain)" ]]; then
    echo "Rien à committer : working tree propre." >&2
    exit 1
fi

echo "▶ Commit : $message"
git add -A
git commit -m "$message"
head_sha="$(git rev-parse HEAD)"

if [[ "$no_push" -eq 0 ]]; then
    echo "▶ Push de la branche $branch…"
    git push origin "$branch"

    if [[ "$branch" == "main" ]] && command -v gh >/dev/null 2>&1; then
        echo "▶ Suivi du workflow GitHub Pages…"
        run_status=""
        run_conclusion=""
        run_url=""
        for _ in $(seq 1 45); do
            line="$(gh run list --workflow=deploy.yml --commit "$head_sha" --limit 1 \
                --json status,conclusion,url \
                --jq '.[0] | [.status, (.conclusion // ""), (.url // "")] | @tsv' 2>/dev/null || true)"
            if [[ -n "$line" ]]; then
                IFS=$'\t' read -r run_status run_conclusion run_url <<< "$line"
                if [[ "$run_status" == "completed" ]]; then
                    break
                fi
            fi
            sleep 3
        done
        if [[ -z "$run_status" ]]; then
            echo "⚠️ Workflow Pages non détecté pour le commit $head_sha."
            if [[ "$strict" -eq 1 ]]; then
                exit 1
            fi
        elif [[ "$run_status" == "completed" && "$run_conclusion" == "success" ]]; then
            echo "Déploiement GitHub Pages OK : https://activa73.github.io/ev-data-viewer/"
            [[ -n "$run_url" ]] && echo "Workflow : $run_url"
        elif [[ "$run_status" == "completed" ]]; then
            echo "⚠️ Workflow Pages terminé en échec ($run_conclusion) : ${run_url:-inconnu}"
            if [[ "$strict" -eq 1 ]]; then
                exit 1
            fi
        else
            echo "⏳ Workflow Pages encore en cours ($run_status) : ${run_url:-voir Actions}"
        fi
    fi
else
    echo "▶ Push ignoré (--no-push) : déploiement Pages non déclenché."
fi

if [[ "$publish" -eq 1 ]]; then
    version="$(node -p "require('./package.json').version")"
    tag="v${version}"
    echo "▶ Release GitHub $tag avec dist/ zippé…"
    tmp_dir="$(mktemp -d)"
    zip_path="$tmp_dir/ev-data-viewer-${version}.zip"
    python3 - "$zip_path" <<'PY'
import os
import sys
import zipfile

zip_path = sys.argv[1]
with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as archive:
    for root, _, files in os.walk("dist"):
        for name in files:
            full = os.path.join(root, name)
            archive.write(full, os.path.relpath(full, "dist"))
PY
    if gate_tag="$(git rev-parse -q --verify "refs/tags/${tag}" 2>/dev/null)"; then
        [[ "$gate_tag" == "$head_sha" ]] || {
            echo "Le tag $tag existe déjà sur $gate_tag (différent de HEAD)." >&2
            rm -rf "$tmp_dir"
            exit 1
        }
    else
        git tag "$tag" "$head_sha"
    fi
    if [[ "$no_push" -eq 0 ]]; then
        git push origin "$tag"
    fi
    notes="EV Data Viewer ${version} — site statique déployé sur GitHub Pages : https://activa73.github.io/ev-data-viewer/"
    if gh release view "$tag" >/dev/null 2>&1; then
        gh release upload "$tag" "$zip_path" --clobber
        gh release edit "$tag" --title "EV Data Viewer ${version}" --notes "$notes"
    else
        gh release create "$tag" "$zip_path" --title "EV Data Viewer ${version}" --notes "$notes"
    fi
    rm -rf "$tmp_dir"
    echo "Release publiée : https://github.com/activa73/ev-data-viewer/releases/tag/${tag}"
fi

echo "✅ Fin de tâche terminée."
