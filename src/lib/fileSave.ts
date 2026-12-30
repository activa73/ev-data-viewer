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
}

type ShowSaveFilePicker = (options?: SaveFilePickerOptions) => Promise<FileHandle>;

export interface SaveTextResult {
  name: string;
  /** `true` si le fichier a été enregistré via le sélecteur natif, `false` via téléchargement. */
  direct: boolean;
}

export interface SaveDestination {
  name: string;
  write: (content: string | Uint8Array) => Promise<SaveTextResult>;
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
  /** `true` si le sélecteur natif est disponible mais a échoué : on propose de réessayer. */
  pickerFailed?: boolean;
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
          <div class="dialog-note" data-save-note>
            ${
              options.pickerFailed
                ? 'Le sélecteur de fichier n’a pas pu s’ouvrir. Cliquez sur Réessayer pour choisir l’emplacement.'
                : 'Cliquez sur Enregistrer pour télécharger le fichier sous ce nom.'
            }
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn" data-save-cancel>Annuler</button>
          <button type="button" class="btn primary" data-save-confirm>${
            options.pickerFailed ? 'Réessayer…' : 'Enregistrer'
          }</button>
        </div>
      </div>
    `;
    const input = overlay.querySelector<HTMLInputElement>('[data-save-name]');
    if (!input) {
      resolve(null);
      return;
    }
    input.value = options.fileName;
    const note = overlay.querySelector<HTMLElement>('[data-save-note]');
    let busy = false;
    const cleanup = (result: SaveTextResult | null) => {
      window.removeEventListener('keydown', onKeyDown);
      overlay.remove();
      resolve(result);
    };
    const confirm = () => {
      if (busy) return;
      const name = input.value.trim() || options.fileName;
      const picker = getSavePicker();
      if (picker) {
        busy = true;
        if (note) note.textContent = 'Choisissez l’emplacement du fichier…';
        void picker({ suggestedName: name })
          .then(async (handle) => {
            const writable = await handle.createWritable();
            await writable.write(options.content);
            await writable.close();
            cleanup({ name: handle.name ?? name, direct: true });
          })
          .catch((error: unknown) => {
            busy = false;
            if (error instanceof DOMException && error.name === 'AbortError') {
              if (note) note.textContent = 'Enregistrement annulé. Cliquez sur Réessayer pour choisir l’emplacement.';
              return;
            }
            if (note) {
              note.textContent = `Le sélecteur n’a pas pu s’ouvrir : ${
                error instanceof Error ? error.message : String(error)
              }`;
            }
          });
        return;
      }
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

/**
 * Ouvre immédiatement le sélecteur natif (doit être appelé dans le geste
 * utilisateur) ou retourne `null` si l'API n'est pas disponible.
 */
export function requestSaveDestination(
  fileName: string,
): Promise<SaveDestination | null> | null {
  const picker = getSavePicker();
  if (!picker) return null;
  return picker({ suggestedName: fileName })
    .then((handle) => ({
      name: handle.name ?? fileName,
      write: async (content: string | Uint8Array) => {
        const writable = await handle.createWritable();
        await writable.write(content);
        await writable.close();
        return { name: handle.name ?? fileName, direct: true };
      },
    }))
    .catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'AbortError') return null;
      throw error instanceof Error ? error : new Error(String(error));
    });
}

async function saveContent(options: {
  fileName: string;
  content: string | Uint8Array;
  description: string;
  accept: Record<string, string[]>;
  mimeType: string;
}): Promise<SaveTextResult | null> {
  const dialogOptions: SaveDialogOptions = {
    fileName: options.fileName,
    content: options.content,
    mimeType: options.mimeType,
  };
  const destinationPromise = requestSaveDestination(options.fileName);
  if (!destinationPromise) {
    return openSaveDialog(dialogOptions);
  }
  try {
    const destination = await destinationPromise;
    if (!destination) return null;
    return await destination.write(options.content);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null;
    // Le sélecteur existe mais a échoué : on ne télécharge pas silencieusement
    // (certains navigateurs bloquent les téléchargements suivants), on laisse
    // réessayer depuis un nouveau clic utilisateur.
    return openSaveDialog({ ...dialogOptions, pickerFailed: true });
  }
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
