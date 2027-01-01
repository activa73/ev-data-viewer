export interface ColumnMenuOptions {
  canHide: boolean;
  hasHidden: boolean;
  onHide: () => void;
  onShowAll: () => void;
}

/** Menu contextuel d'en-tête de colonne : masquer une colonne ou tout réafficher. */
export class ColumnContextMenu {
  private readonly el: HTMLElement;
  private readonly hideBtn: HTMLButtonElement;
  private readonly showBtn: HTMLButtonElement;
  private options: ColumnMenuOptions | null = null;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'column-context-menu hidden';
    this.el.dataset.columnContextMenu = '';
    this.el.innerHTML = `
      <button type="button" data-column-menu-hide>Masquer la colonne</button>
      <button type="button" data-column-menu-show-all>Afficher toutes les colonnes masquées</button>
    `;
    document.body.appendChild(this.el);
    this.hideBtn = this.el.querySelector<HTMLButtonElement>('[data-column-menu-hide]')!;
    this.showBtn = this.el.querySelector<HTMLButtonElement>('[data-column-menu-show-all]')!;

    this.el.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target.closest('[data-column-menu-hide]')) {
        const options = this.options;
        this.close();
        options?.onHide();
        return;
      }
      if (target.closest('[data-column-menu-show-all]')) {
        const options = this.options;
        this.close();
        options?.onShowAll();
      }
    });
    document.addEventListener('pointerdown', (event) => {
      const target = event.target as HTMLElement | null;
      if (!target || this.el.classList.contains('hidden')) return;
      if (!target.closest('[data-column-context-menu]')) this.close();
    });
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Escape' || this.el.classList.contains('hidden')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        this.close();
      },
      true,
    );
  }

  open(x: number, y: number, options: ColumnMenuOptions): void {
    this.options = options;
    this.hideBtn.disabled = !options.canHide;
    this.showBtn.classList.toggle('hidden', !options.hasHidden);
    this.el.classList.remove('hidden');
    const rect = this.el.getBoundingClientRect();
    const left = Math.min(x, window.innerWidth - rect.width - 8);
    const top = Math.min(y, window.innerHeight - rect.height - 8);
    this.el.style.left = `${Math.max(8, left)}px`;
    this.el.style.top = `${Math.max(8, top)}px`;
  }

  close(): void {
    this.options = null;
    this.el.classList.add('hidden');
  }
}
