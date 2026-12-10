import { adToBs, BS_MONTHS_EN, BS_MONTHS_NE, toNepaliDigits } from '@ims/shared';
import type { Lang } from './i18n';

/** Bikram Sambat date for display, e.g. "2083 Mangsir 24" or "२०८३ मंसिर २४". */
export function bsDate(value: string | Date, lang: Lang = 'en'): string {
  const bs = adToBs(value);
  if (!bs) return '';
  const text =
    lang === 'ne'
      ? `${toNepaliDigits(bs.year)} ${BS_MONTHS_NE[bs.month - 1]} ${toNepaliDigits(bs.day)}`
      : `${bs.year} ${BS_MONTHS_EN[bs.month - 1]} ${bs.day}`;
  return bs.provisional ? `${text}*` : text;
}

/** AD date and time in Nepal time with the BS date beside it: "10 Dec 2026, 14:30 (BS 2083 Mangsir 24)". */
export function dateTimeBoth(value: string | Date, lang: Lang = 'en'): string {
  const d = typeof value === 'string' ? new Date(value) : value;
  const ad = d.toLocaleString('en-GB', {
    timeZone: 'Asia/Kathmandu',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const bs = bsDate(d, lang);
  return bs ? `${ad} (BS ${bs})` : ad;
}

/** A YYYY-MM-DD date input value shown in BS, for filters. */
export function bsOfIsoDate(iso: string, lang: Lang = 'en'): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  return bsDate(new Date(`${iso}T06:00:00Z`), lang);
}

/** Today's date in Nepal as YYYY-MM-DD. */
export function nepalToday(now = new Date()): string {
  return new Date(now.getTime() + (5 * 60 + 45) * 60_000).toISOString().slice(0, 10);
}
