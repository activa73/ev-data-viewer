import { describe, expect, it } from 'vitest';
import { isChromiumBrowser } from '../src/lib/fileSave';

describe('isChromiumBrowser', () => {
  it('détecte Chrome, Edge, Opera, Brave et Vivaldi', () => {
    const chromiumUas = [
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/115.0.0.0',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Vivaldi/7.0',
      'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
    ];
    for (const userAgent of chromiumUas) {
      expect(isChromiumBrowser({ userAgent }), userAgent).toBe(true);
    }
  });

  it('ne classe pas Firefox, Safari et WebKit/iOS comme Chromium', () => {
    const otherUas = [
      'Mozilla/5.0 (X11; Linux x86_64; rv:162.0) Gecko/20100101 Firefox/162.0',
      'Mozilla/5.0 (Android 14; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15',
    ];
    for (const userAgent of otherUas) {
      expect(isChromiumBrowser({ userAgent }), userAgent).toBe(false);
    }
  });

  it('utilise userAgentData quand le User-Agent est réduit', () => {
    expect(isChromiumBrowser({ userAgent: '', userAgentData: { brands: [{ brand: 'Chromium' }] } })).toBe(true);
    expect(isChromiumBrowser({ userAgent: '', userAgentData: { brands: [{ brand: 'Google Chrome' }] } })).toBe(true);
    expect(isChromiumBrowser({ userAgent: '', userAgentData: { brands: [{ brand: 'Not/A)Brand' }] } })).toBe(false);
    expect(isChromiumBrowser(undefined)).toBe(false);
  });
});
