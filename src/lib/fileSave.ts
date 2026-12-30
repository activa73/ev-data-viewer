interface FileWriteStream {
  write: (data: string | Blob | Uint8Array) => Promise<void>;
  close: () => Promise<void>;
}

interface FileHandle {
  name?: string;
  createWritable: () => Promise<FileWriteStream>;
}

interface SaveFilePickerOptions {
  suggestedName?: string;
  types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  excludeAcceptAllOption?: boolean;
}

type ShowSaveFilePicker = (options?: SaveFilePickerOptions) => Promise<FileHandle>;

export interface SaveTextResult {
  name: string;
  /** `true` si le fichier a été enregistré via le sélecteur de dossier, `false` via téléchargement. */
  direct: boolean;
}

function getSavePicker(): ShowSaveFilePicker | null {
  const picker = (window as unknown as { showSaveFilePicker?: ShowSaveFilePicker })
    .showSaveFilePicker;
  return typeof picker === 'function' ? picker.bind(window) : null;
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
            Votre navigateur ne permet pas de choisir le dossier directement : le fichier sera
            téléchargé avec ce nom. Vérifiez le dossier de téléchargements de votre navigateur.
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
      if (target === overlay || target.closest('[data-save-cancel]')) {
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
  const picker = getSavePicker();
  if (!picker) {
    return openSaveDialog({
      fileName: options.fileName,
      content: options.content,
      mimeType: options.mimeType,
    });
  }
  try {
    const handle = await picker({
      suggestedName: options.fileName,
      types: [{ description: options.description, accept: options.accept }],
    });
    const writable = await handle.createWritable();
    await writable.write(options.content);
    await writable.close();
    return { name: handle.name ?? options.fileName, direct: true };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null;
    throw error instanceof Error ? error : new Error(String(error));
  }
}

/**
 * Enregistre un fichier texte : via `showSaveFilePicker` quand disponible
 * (dialogue natif de choix du nom et du dossier), sinon boîte de dialogue
 * interne de choix du nom suivie d'un téléchargement direct.
 */
export function saveTextWithPicker(options: {
  fileName: string;
  content: string;
  description: string;
  accept: Record<string, string[]>;
  mimeType: string;
}): Promise<SaveTextResult | null> {
  return saveContent(options);
}

/** Enregistre un fichier binaire (ex. PDF) via le sélecteur ou la boîte de dialogue interne. */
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
