import { describe, expect, it } from 'vitest';
import { DICTIONARIES as WEB } from '../../../web/src/lib/i18n';
import { DICTIONARIES, translate, type MessageKey } from './i18n';

describe('mobile i18n', () => {
  it('has every web key with the same English and Nepali text', () => {
    for (const lang of ['en', 'ne'] as const) {
      for (const [key, text] of Object.entries(WEB[lang])) {
        expect(DICTIONARIES[lang][key as MessageKey], `${lang}:${key}`).toBe(text);
      }
    }
  });

  it('only adds phone keys under mobile.*', () => {
    const extra = Object.keys(DICTIONARIES.en).filter((k) => !(k in WEB.en));
    expect(extra.length).toBeGreaterThan(0);
    for (const k of extra) expect(k.startsWith('mobile.')).toBe(true);
  });

  it('falls back to English for missing Nepali strings', () => {
    expect(translate('ne', 'mobile.scan.find')).toBe('Find');
    expect(translate('ne', 'nav.home')).toBe('गृहपृष्ठ');
  });
});
