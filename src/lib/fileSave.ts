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
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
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
    downloadContent(options.content, options.fileName, options.mimeType);
    return { name: options.fileName, direct: false };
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
 * (choix du dossier), sinon repli sur le téléchargement du navigateur.
 * Retourne `null` si l'utilisateur annule le sélecteur.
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

/** Enregistre un fichier binaire (ex. PDF) via le sélecteur, avec repli téléchargement. */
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
