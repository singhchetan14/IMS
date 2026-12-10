import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

/**
 * A deliberately tiny translation layer: English and Nepali for navigation and page titles.
 * Missing Nepali strings fall back to English, so screens never show a raw key.
 */
export type Lang = 'en' | 'ne';

const en = {
  'nav.home': 'Home',
  'nav.sell': 'Sell',
  'nav.products': 'Products',
  'nav.stock': 'Stock',
  'nav.sales': 'Sales',
  'nav.customers': 'Customers',
  'nav.purchasing': 'Buying',
  'nav.reorder': 'Reorder',
  'nav.counts': 'Counts',
  'nav.transfers': 'Transfers',
  'nav.reports': 'Reports',
  'nav.labels': 'Labels',
  'nav.users': 'Staff',
  'nav.locations': 'Locations',
  'nav.audit': 'Audit',
  'nav.account': 'My account',
  'page.products': 'Products',
  'page.stock': 'Stock',
  'page.reports': 'Reports',
  'page.labels': 'Print labels',
  'action.signOut': 'Sign out',
  'lang.label': 'Language',
} as const;

export type MessageKey = keyof typeof en;

const ne: Partial<Record<MessageKey, string>> = {
  'nav.home': 'गृहपृष्ठ',
  'nav.sell': 'बिक्री गर्नुहोस्',
  'nav.products': 'सामान',
  'nav.stock': 'मौज्दात',
  'nav.sales': 'बिक्री',
  'nav.customers': 'ग्राहक',
  'nav.purchasing': 'खरिद',
  'nav.reorder': 'पुनः अर्डर',
  'nav.counts': 'गणना',
  'nav.transfers': 'स्थानान्तरण',
  'nav.reports': 'प्रतिवेदन',
  'nav.labels': 'लेबल',
  'nav.users': 'कर्मचारी',
  'nav.locations': 'स्थान',
  'nav.audit': 'लेखा जाँच',
  'nav.account': 'मेरो खाता',
  'page.products': 'सामान',
  'page.stock': 'मौज्दात',
  'page.reports': 'प्रतिवेदन',
  'page.labels': 'लेबल छाप्नुहोस्',
  'action.signOut': 'बाहिर निस्कनुहोस्',
  'lang.label': 'भाषा',
};

export const DICTIONARIES: Record<Lang, Partial<Record<MessageKey, string>>> = { en, ne };
const STORAGE_KEY = 'ims.lang';

export function translate(lang: Lang, key: MessageKey): string {
  return DICTIONARIES[lang][key] ?? en[key];
}

function initialLang(): Lang {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'ne' ? 'ne' : 'en';
  } catch {
    return 'en';
  }
}

interface I18n {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (key: MessageKey) => string;
}

const I18nContext = createContext<I18n>({
  lang: 'en',
  setLang: () => undefined,
  t: (key) => en[key],
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Private mode: keep the choice for this visit only.
    }
    document.documentElement.lang = next;
  }, []);
  const value = useMemo(
    () => ({ lang, setLang, t: (k: MessageKey) => translate(lang, k) }),
    [lang, setLang],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  return useContext(I18nContext);
}
