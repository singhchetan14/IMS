import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { DICTIONARIES, I18nProvider, translate, useI18n } from './i18n';

function Probe() {
  const { t, setLang } = useI18n();
  return (
    <div>
      <span data-testid="title">{t('nav.reports')}</span>
      <button type="button" onClick={() => setLang('ne')}>
        ne
      </button>
    </div>
  );
}

describe('i18n', () => {
  beforeEach(() => localStorage.clear());

  it('translates and falls back to English', () => {
    expect(translate('ne', 'nav.stock')).toBe('मौज्दात');
    expect(Object.keys(DICTIONARIES.ne).length).toBe(Object.keys(DICTIONARIES.en).length);
  });

  it('switches language and remembers it', () => {
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByTestId('title').textContent).toBe('Reports');
    act(() => screen.getByText('ne').click());
    expect(screen.getByTestId('title').textContent).toBe('प्रतिवेदन');
    expect(localStorage.getItem('ims.lang')).toBe('ne');
    expect(document.documentElement.lang).toBe('ne');
  });
});
