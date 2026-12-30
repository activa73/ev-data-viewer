export interface SaveTextResult {
  name: string;
  /** Toujours `false` : enregistrement via téléchargement standard du navigateur. */
  direct: boolean;
}

function downloadContent(
  content: string | Uint8Array,
  fileName: string,
  mimeType: string,
): void {
  const blob = new Blob([content as BlobPart], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  window.setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(url);
  }, 60_000);
}

interface SaveDialogOptions {
  fileName: string;
  content: string | Uint8Array;
  mimeType: string;
}

function openSaveDialog(options: SaveDialogOptions): Promise<SaveTextResult | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay save-dialog-overlay';
    overlay.innerHTML = `
      <div class="modal-card save-dialog-card" role="dialog" aria-modal="true" aria-labelledby="save-dialog-title">
        <div class="modal-head">
          <h3 id="save-dialog-title">Enregistrer le fichier</h3>
          <button type="button" class="btn icon-btn" data-save-cancel title="Fermer" aria-label="Fermer">×</button>
        </div>
        <div class="modal-body">
          <label class="save-dialog-field">Nom du fichier
            <input type="text" data-save-name spellcheck="false" autocomplete="off" />
          </label>
          <div class="dialog-note">
            Choisissez le nom puis cliquez sur Enregistrer. Le navigateur enregistre ensuite le
            fichier selon ses paramètres (choix du chemin ou dossier de téléchargement).
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn" data-save-cancel>Annuler</button>
          <button type="button" class="btn primary" data-save-confirm>Enregistrer</button>
        </div>
      </div>
    `;
    const input = overlay.querySelector<HTMLInputElement>('[data-save-name]');
    if (!input) {
      resolve(null);
      return;
    }
    input.value = options.fileName;
    const cleanup = (result: SaveTextResult | null) => {
      window.removeEventListener('keydown', onKeyDown);
      overlay.remove();
      resolve(result);
    };
    const confirm = () => {
      const name = input.value.trim() || options.fileName;
      downloadContent(options.content, name, options.mimeType);
      cleanup({ name, direct: false });
    };
    const cancel = () => cleanup(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancel();
      } else if (event.key === 'Enter' && event.target === input) {
        event.preventDefault();
        confirm();
      }
    };
    overlay.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target.closest('[data-save-cancel]')) {
        cancel();
        return;
      }
      if (target.closest('[data-save-confirm]')) confirm();
    });
    window.addEventListener('keydown', onKeyDown);
    document.body.appendChild(overlay);
    input.focus();
    const dot = input.value.lastIndexOf('.');
    if (dot > 0) input.setSelectionRange(0, dot);
    else input.select();
  });
}

async function saveContent(options: {
  fileName: string;
  content: string | Uint8Array;
  description: string;
  accept: Record<string, string[]>;
  mimeType: string;
}): Promise<SaveTextResult | null> {
  return openSaveDialog({
    fileName: options.fileName,
    content: options.content,
    mimeType: options.mimeType,
  });
}

export function saveTextWithPicker(options: {
  fileName: string;
  content: string;
  description: string;
  accept: Record<string, string[]>;
  mimeType: string;
}): Promise<SaveTextResult | null> {
  return saveContent(options);
}

export function saveBytesWithPicker(options: {
  fileName: string;
  bytes: Uint8Array;
  description: string;
  accept: Record<string, string[]>;
  mimeType: string;
}): Promise<SaveTextResult | null> {
  return saveContent({
    fileName: options.fileName,
    content: options.bytes,
    description: options.description,
    accept: options.accept,
    mimeType: options.mimeType,
  });
}
