export const TRANSCRIBE_MODELS = [
  'Xenova/whisper-tiny',
  'Xenova/whisper-base',
  'Xenova/whisper-small',
] as const;

const TRANSCRIBE_MODEL_KEY = 'ev-data-viewer.transcribe-model';
const TRANSCRIBE_MODEL_EVENT = 'ev-transcribe-model-change';

export function loadStoredTranscribeModel(): string {
  try {
    const stored = localStorage.getItem(TRANSCRIBE_MODEL_KEY);
    if (stored && (TRANSCRIBE_MODELS as readonly string[]).includes(stored)) return stored;
  } catch {
    // stockage indisponible
  }
  return 'Xenova/whisper-base';
}

export function saveStoredTranscribeModel(model: string): void {
  try {
    if ((TRANSCRIBE_MODELS as readonly string[]).includes(model)) {
      localStorage.setItem(TRANSCRIBE_MODEL_KEY, model);
    }
  } catch {
    // stockage indisponible
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(TRANSCRIBE_MODEL_EVENT, { detail: model }));
  }
}

export function onTranscribeModelChange(listener: (model: string) => void): void {
  if (typeof window === 'undefined') return;
  window.addEventListener(TRANSCRIBE_MODEL_EVENT, (event) => {
    listener((event as CustomEvent<string>).detail);
  });
}
