export const COLUMN_MIN_WIDTH = 40;

export function loadColumnWidths(storageKey: string, defaults: number[]): number[] {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [...defaults];
    const parsed: unknown = JSON.parse(raw);
    if (
      Array.isArray(parsed) &&
      parsed.length === defaults.length &&
      parsed.every((value) => typeof value === 'number' && Number.isFinite(value))
    ) {
      return parsed.map((value) => Math.max(COLUMN_MIN_WIDTH, Math.round(value)));
    }
  } catch {
    // stockage indisponible ou valeur invalide
  }
  return [...defaults];
}

export function saveColumnWidths(storageKey: string, widths: number[]): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(widths.map((value) => Math.round(value))));
  } catch {
    // stockage indisponible
  }
}

export function attachResizeHandle(
  handle: HTMLElement,
  options: {
    onStart: () => number;
    onMove: (width: number) => void;
    onEnd: () => void;
    onReset: () => void;
  },
): void {
  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = options.onStart();
    handle.classList.add('active');
    document.body.classList.add('col-resizing');
    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.max(COLUMN_MIN_WIDTH, Math.round(startWidth + moveEvent.clientX - startX));
      options.onMove(next);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      handle.classList.remove('active');
      document.body.classList.remove('col-resizing');
      options.onEnd();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
  handle.addEventListener('dblclick', (event) => {
    event.preventDefault();
    event.stopPropagation();
    options.onReset();
  });
}
