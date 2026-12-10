import { useI18n } from '../lib/i18n';

/** English / Nepali switch; the choice is remembered on this device. */
export function LanguageSwitch({ className = '' }: { className?: string }) {
  const { t, lang, setLang } = useI18n();
  return (
    <select
      className={`lang-switch ${className}`.trim()}
      value={lang}
      onChange={(e) => setLang(e.target.value === 'ne' ? 'ne' : 'en')}
      aria-label={t('lang.label')}
    >
      <option value="en">English</option>
      <option value="ne">नेपाली</option>
    </select>
  );
}
