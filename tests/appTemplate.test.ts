import { describe, expect, it } from 'vitest';
import { renderAppTemplate } from '../src/ui/appTemplate';

describe('gabarit principal — version dans l’aide', () => {
  it('affiche la version et la date/heure de release dans la fenêtre d’aide', () => {
    const html = renderAppTemplate();
    expect(html).toContain('data-help-version');
    expect(html).toContain(`Version ${__APP_VERSION__}`);
    expect(html).toContain('release du');
  });
});
