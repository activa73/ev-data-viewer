interface FileWriteStream {
  write: (data: string | Blob) => Promise<void>;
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

function downloadText(content: string, fileName: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/**
 * Enregistre un fichier texte : via `showSaveFilePicker` quand disponible
 * (choix du dossier), sinon repli sur le téléchargement du navigateur.
 * Retourne `null` si l'utilisateur annule le sélecteur.
 */
export async function saveTextWithPicker(options: {
  fileName: string;
  content: string;
  description: string;
  accept: Record<string, string[]>;
  mimeType: string;
}): Promise<SaveTextResult | null> {
  const picker = getSavePicker();
  if (!picker) {
    downloadText(options.content, options.fileName, options.mimeType);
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
