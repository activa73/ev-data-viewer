interface FileWriteStream {
  write: (data: string | Blob | Uint8Array) => Promise<void>;
  close: () => Promise<void>;
}

interface FileHandle {
  name?: string;
  createWritable: () => Promise<FileWriteStream>;
}

interface DirectoryHandle {
  name: string;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FileHandle>;
  queryPermission?: (options: { mode: 'readwrite' }) => Promise<'granted' | 'prompt' | 'denied'>;
  requestPermission?: (options: { mode: 'readwrite' }) => Promise<'granted' | 'prompt' | 'denied'>;
}

interface SaveFilePickerOptions {
  suggestedName?: string;
}

type ShowSaveFilePicker = (options?: SaveFilePickerOptions) => Promise<FileHandle>;
type ShowDirectoryPicker = (options?: { mode?: 'read' | 'readwrite' }) => Promise<DirectoryHandle>;

export interface SaveTextResult {
  name: string;
  /** `true` si le fichier a été écrit directement sur le disque via l'API File System, `false` via téléchargement. */
  direct: boolean;
}

export interface SaveDestination {
  name: string;
  write: (content: string | Uint8Array) => Promise<SaveTextResult>;
}

let saveDirectory: DirectoryHandle | null = null;

function getSavePicker(): ShowSaveFilePicker | null {
  const picker = (window as unknown as { showSaveFilePicker?: ShowSaveFilePicker })
    .showSaveFilePicker;
  return typeof picker === 'function' ? picker.bind(window) : null;
}

function getDirectoryPicker(): ShowDirectoryPicker | null {
  const picker = (window as unknown as { showDirectoryPicker?: ShowDirectoryPicker })
    .showDirectoryPicker;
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

function safeFileName(name: string, fallback: string): string {
  const cleaned = name.trim().replace(/[\\/]/g, '_');
  return cleaned || fallback;
}

async function writeInDirectory(
  directory: DirectoryHandle,
  fileName: string,
  content: string | Uint8Array,
): Promise<SaveTextResult> {
  const handle = await directory.getFileHandle(fileName, { create: true });
  const writable = await handle.createWritable();
  await writable.write(content);
  await writable.close();
  return { name: handle.name ?? fileName, direct: true };
}

function pickDirectory(): Promise<DirectoryHandle | null> | null {
  const picker = getDirectoryPicker();
  if (!picker) return null;
  try {
    return picker({ mode: 'readwrite' }).catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'AbortError') return null;
      throw error;
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return Promise.resolve(null);
    return Promise.reject(error);
  }
}

async function ensureDirectoryPermission(directory: DirectoryHandle): Promise<boolean> {
  try {
    if (!directory.queryPermission) return true;
    const permission = await directory.queryPermission({ mode: 'readwrite' });
    if (permission === 'granted') return true;
    if (permission === 'prompt' && directory.requestPermission) {
      return (await directory.requestPermission({ mode: 'readwrite' })) === 'granted';
    }
    return false;
  } catch {
    return true;
  }
}

interface SaveDialogOptions {
  fileName: string;
  content: string | Uint8Array;
  mimeType: string;
}

function openSaveDialog(options: SaveDialogOptions): Promise<SaveTextResult | null> {
  return new Promise((resolve) => {
    const directorySupported = getDirectoryPicker() !== null;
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
          ${
            directorySupported
              ? `<div class="save-dialog-folder">
                  <span>Dossier : <strong data-save-folder></strong></span>
                  <button type="button" class="link-btn" data-save-change-folder>Changer…</button>
                </div>`
              : ''
          }
          <div class="dialog-note" data-save-note>
            ${
              directorySupported
                ? 'Choisissez le nom puis cliquez sur Enregistrer. Le dossier choisi sera mémorisé pour les prochains exports.'
                : 'Cliquez sur Enregistrer pour télécharger le fichier sous ce nom.'
            }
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
    const folderEl = overlay.querySelector<HTMLElement>('[data-save-folder]');
    const noteEl = overlay.querySelector<HTMLElement>('[data-save-note]');
    const updateFolderLabel = () => {
      if (folderEl) folderEl.textContent = saveDirectory?.name ?? 'aucun (à choisir)';
    };
    updateFolderLabel();
    let busy = false;
    const cleanup = (result: SaveTextResult | null) => {
      window.removeEventListener('keydown', onKeyDown);
      overlay.remove();
      resolve(result);
    };
    const confirm = () => {
      if (busy) return;
      const name = safeFileName(input.value, options.fileName);
      const picker = getDirectoryPicker();
      if (picker) {
        busy = true;
        const directoryPromise = saveDirectory
          ? Promise.resolve(saveDirectory)
          : pickDirectory();
        if (!directoryPromise) {
          downloadContent(options.content, name, options.mimeType);
          cleanup({ name, direct: false });
          return;
        }
        void directoryPromise
          .then(async (directory) => {
            if (!directory) {
              busy = false;
              return;
            }
            if (!(await ensureDirectoryPermission(directory))) {
              busy = false;
              if (noteEl) noteEl.textContent = "Accès au dossier refusé. Choisissez un autre dossier.";
              return;
            }
            saveDirectory = directory;
            updateFolderLabel();
            const result = await writeInDirectory(directory, name, options.content);
            cleanup(result);
          })
          .catch((error: unknown) => {
            busy = false;
            if (noteEl) {
              noteEl.textContent = `Erreur d’enregistrement : ${
                error instanceof Error ? error.message : String(error)
              }`;
            }
          });
        return;
      }
      const nativePicker = getSavePicker();
      if (nativePicker) {
        busy = true;
        void nativePicker({ suggestedName: name })
          .then(async (handle) => {
            const writable = await handle.createWritable();
            await writable.write(options.content);
            await writable.close();
            cleanup({ name: handle.name ?? name, direct: true });
          })
          .catch((error: unknown) => {
            if (error instanceof DOMException && error.name === 'AbortError') {
              busy = false;
              return;
            }
            downloadContent(options.content, name, options.mimeType);
            cleanup({ name, direct: false });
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
      if (target.closest('[data-save-change-folder]')) {
        if (busy) return;
        busy = true;
        const promise = pickDirectory();
        if (!promise) {
          busy = false;
          return;
        }
        void promise
          .then((directory) => {
            busy = false;
            if (directory) {
              saveDirectory = directory;
              updateFolderLabel();
              if (noteEl) noteEl.textContent = 'Dossier mis à jour. Cliquez sur Enregistrer pour valider.';
            }
          })
          .catch((error: unknown) => {
            busy = false;
            if (noteEl) {
              noteEl.textContent = `Impossible de choisir le dossier : ${
                error instanceof Error ? error.message : String(error)
              }`;
            }
          });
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
 * Ouvre immédiatement un dialogue de choix de fichier ou de dossier selon
 * les API disponibles.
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
