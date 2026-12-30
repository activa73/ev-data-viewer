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

function getSavePicker(): ShowSaveFilePicker | null {
  const picker = (window as unknown as { showSaveFilePicker?: ShowSaveFilePicker })
    .showSaveFilePicker;
  return typeof picker === 'function' ? picker.bind(window) : null;
}

export function canSaveWithPicker(): boolean {
  return getSavePicker() !== null;
}

/**
 * Demande le chemin via le dialogue « Enregistrer sous » puis écrit le texte.
 * Retourne le nom du fichier enregistré, ou `null` si l'utilisateur annule.
 * Ne fait jamais de téléchargement classique.
 */
export async function saveTextWithPicker(options: {
  fileName: string;
  content: string;
  description: string;
  accept: Record<string, string[]>;
}): Promise<string | null> {
  const picker = getSavePicker();
  if (!picker) {
    throw new Error('Enregistrement direct non pris en charge par ce navigateur.');
  }
  try {
    const handle = await picker({
      suggestedName: options.fileName,
      types: [{ description: options.description, accept: options.accept }],
    });
    const writable = await handle.createWritable();
    await writable.write(options.content);
    await writable.close();
    return handle.name ?? options.fileName;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null;
    throw error instanceof Error ? error : new Error(String(error));
  }
}
