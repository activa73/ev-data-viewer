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
  /** `true` si le fichier a été enregistré via le sélecteur natif ou le lien de téléchargement, `false` si annulé. */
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

function safeFileName(name: string, fallback: string): string {
  const cleaned = name.trim().replace(/[\\/]/g, '_');
  return cleaned || fallback;
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

interface NavigatorLike {
  userAgent?: string;
  userAgentData?: { brands?: Array<{ brand?: string }> };
}

/**
 * Détecte les navigateurs basés sur Chromium (Chrome, Edge, Opera, Brave,
 * Vivaldi, Chrome Android…), qui appliquent la limite de téléchargements
 * multiples par onglet. Firefox, Safari et les navigateurs WebKit n'y sont
 * pas soumis.
 */
export function isChromiumBrowser(nav: NavigatorLike | undefined): boolean {
  if (!nav) return false;
  const brands = nav.userAgentData?.brands;
  if (
    Array.isArray(brands) &&
    brands.some((entry) =>
      /chromium|google chrome|microsoft edge|opera|brave|vivaldi/i.test(entry?.brand ?? ''),
    )
  ) {
    return true;
  }
  const ua = nav.userAgent ?? '';
  // Firefox/Safari/iOS (CriOS, FxiOS) ne contiennent aucun de ces jetons.
  return /Chrome\/|Chromium\/|Edg\/|OPR\/|HeadlessChrome\//i.test(ua);
}

const IS_CHROMIUM = isChromiumBrowser(
  typeof navigator !== 'undefined'
    ? (navigator as unknown as NavigatorLike)
    : undefined,
);

/**
 * Les navigateurs Chromium limitent les téléchargements à un par onglet
 * lorsque la permission « Téléchargements automatiques » du site est bloquée
 * (cas de Brave avec `localhost:5173`). Chaque téléchargement est donc
 * déclenché depuis une fenêtre auxiliaire éphémère, qui bénéficie de son
 * propre compteur, puis se referme immédiatement.
 */
function triggerDownloadInHelperWindow(blobUrl: string, fileName: string): boolean {
  let popup: Window | null = null;
  try {
    popup = window.open('', '_blank', 'width=320,height=140');
  } catch {
    return false;
  }
  if (!popup) return false;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Enregistrement…</title></head><body style="font-family:sans-serif"><p>Ouverture de l’enregistrement…</p><a id="dl" download="${escapeAttr(fileName)}" href="${escapeAttr(blobUrl)}">Enregistrer</a><script>document.getElementById('dl').click(); setTimeout(function(){ window.close(); }, 250);<\/script></body></html>`;
  try {
    popup.document.open();
    popup.document.write(html);
    popup.document.close();
  } catch {
    try {
      popup.close();
    } catch {
      // fenêtre déjà fermée
    }
    return false;
  }
  return true;
}

/**
 * Dialogue de nom avec un vrai lien `<a download>` cliqué par l'utilisateur.
 * Un vrai clic utilisateur est nécessaire : les téléchargements déclenchés
 * par programme (`link.click()`) sont bloqués après le premier par certains
 * navigateurs (dont Brave).
 */
function openDownloadDialog(options: {
  fileName: string;
  content: string | Uint8Array;
  mimeType: string;
}): Promise<SaveTextResult | null> {
  return new Promise((resolve) => {
    const blob = new Blob([options.content as BlobPart], { type: options.mimeType });
    const blobUrl = URL.createObjectURL(blob);
    let downloadTriggered = false;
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
            ${
              IS_CHROMIUM
                ? 'Choisissez le nom puis cliquez sur Enregistrer : le fichier sera téléchargé par le navigateur (choix de l’emplacement s’il le propose).'
                : 'Choisissez le nom puis cliquez sur Enregistrer. Le fichier sera téléchargé dans le dossier Téléchargements du navigateur ; pour choisir l’emplacement à chaque fois, activez « Toujours demander où enregistrer les fichiers » dans ses paramètres.'
            }
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn" data-save-cancel>Annuler</button>
          <a class="btn primary" data-save-confirm href="${blobUrl}" download="${escapeAttr(options.fileName)}">Enregistrer</a>
        </div>
      </div>
    `;
    const input = overlay.querySelector<HTMLInputElement>('[data-save-name]');
    const confirmEl = overlay.querySelector<HTMLAnchorElement>('[data-save-confirm]');
    if (!input || !confirmEl) {
      URL.revokeObjectURL(blobUrl);
      resolve(null);
      return;
    }
    input.value = options.fileName;
    const currentName = () => safeFileName(input.value, options.fileName);
    const cleanup = (result: SaveTextResult | null) => {
      window.removeEventListener('keydown', onKeyDown);
      overlay.remove();
      if (!downloadTriggered) URL.revokeObjectURL(blobUrl);
      resolve(result);
    };
    input.addEventListener('input', () => {
      confirmEl.setAttribute('download', currentName());
    });
    confirmEl.addEventListener('click', (event) => {
      const name = currentName();
      confirmEl.setAttribute('download', name);
      if (IS_CHROMIUM && triggerDownloadInHelperWindow(blobUrl, name)) {
        event.preventDefault();
      }
      downloadTriggered = true;
      // Laisse le navigateur démarrer le téléchargement puis libère l'URL
      // bien après la validation du dialogue d'emplacement.
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 10 * 60_000);
      window.setTimeout(() => {
        cleanup({ name, direct: true });
      }, 300);
    });
    const cancel = () => cleanup(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancel();
      } else if (event.key === 'Enter' && event.target === input) {
        event.preventDefault();
        // Un clic programmatique sur le lien perdrait le geste utilisateur :
        // on déplace le focus sur le lien, que l'utilisateur valide nativement.
        confirmEl.focus();
      }
    };
    overlay.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target.closest('[data-save-cancel]')) cancel();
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
 * Dialogue de secours quand le sélecteur natif existe mais a échoué
 * (perte de geste utilisateur, erreur du navigateur, etc.) : le clic sur
 * Réessayer relance le sélecteur dans un nouveau geste utilisateur.
 */
function openPickerRetryDialog(options: {
  fileName: string;
  content: string | Uint8Array;
}): Promise<SaveTextResult | null> {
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
            Le sélecteur de fichier n’a pas pu s’ouvrir. Cliquez sur Réessayer pour choisir l’emplacement.
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn" data-save-cancel>Annuler</button>
          <button type="button" class="btn primary" data-save-confirm>Réessayer…</button>
        </div>
      </div>
    `;
    const input = overlay.querySelector<HTMLInputElement>('[data-save-name]');
    const note = overlay.querySelector<HTMLElement>('[data-save-note]');
    if (!input) {
      resolve(null);
      return;
    }
    input.value = options.fileName;
    let busy = false;
    const cleanup = (result: SaveTextResult | null) => {
      window.removeEventListener('keydown', onKeyDown);
      overlay.remove();
      resolve(result);
    };
    const confirm = () => {
      if (busy) return;
      const picker = getSavePicker();
      if (!picker) {
        cleanup(null);
        return;
      }
      const name = safeFileName(input.value, options.fileName);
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
  mimeType: string;
}): Promise<SaveTextResult | null> {
  const destinationPromise = requestSaveDestination(options.fileName);
  if (!destinationPromise) {
    return openDownloadDialog(options);
  }
  try {
    const destination = await destinationPromise;
    if (!destination) return null;
    return await destination.write(options.content);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null;
    return openPickerRetryDialog(options);
  }
}

export function saveTextWithPicker(options: {
  fileName: string;
  content: string;
  description: string;
  accept: Record<string, string[]>;
  mimeType: string;
}): Promise<SaveTextResult | null> {
  return saveContent({
    fileName: options.fileName,
    content: options.content,
    mimeType: options.mimeType,
  });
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
    mimeType: options.mimeType,
  });
}
