/**
 * Bikram Sambat (BS) ⇄ Gregorian (AD) date conversion, table driven.
 *
 * Month lengths come from published Nepali calendars as tabulated by two independent
 * MIT-licensed projects, `nepali-date-converter` 3.4.2 (github.com/subeshb1/Nepali-Date) and
 * `nepali-date-library` 1.1.16 (github.com/SandipGhimire/Nepali-Date-Library-NodeJS).
 * Both agree for BS 2070–2084. From BS 2085 the calendars are not yet officially published and
 * the two sources differ; we use nepali-date-library's projection and flag those dates as
 * `provisional` so callers can show them with care. Update the table when the Nepal Panchanga
 * Nirnayak Samiti publishes new years.
 *
 * Epoch: BS 2070-01-01 (Baisakh 1) = AD 2013-04-14.
 */
export const BS_MONTH_DAYS: Readonly<Record<number, readonly number[]>> = {
  2070: [31, 31, 31, 32, 31, 31, 29, 30, 30, 29, 30, 30],
  2071: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2072: [31, 32, 31, 32, 31, 30, 30, 29, 30, 29, 30, 30],
  2073: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 31],
  2074: [31, 31, 31, 32, 31, 31, 30, 29, 30, 29, 30, 30],
  2075: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2076: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 30],
  2077: [31, 32, 31, 32, 31, 30, 30, 30, 29, 30, 29, 31],
  2078: [31, 31, 31, 32, 31, 31, 30, 29, 30, 29, 30, 30],
  2079: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2080: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 30],
  2081: [31, 32, 31, 32, 31, 30, 30, 30, 29, 30, 29, 31],
  2082: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2083: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2084: [31, 31, 32, 31, 31, 30, 30, 30, 29, 30, 30, 30],
  // Provisional from here on (see above).
  2085: [30, 32, 31, 32, 31, 30, 30, 30, 29, 30, 29, 31],
  2086: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2087: [31, 31, 32, 32, 31, 30, 30, 29, 30, 29, 30, 30],
  2088: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 31],
  2089: [30, 32, 31, 32, 31, 30, 30, 30, 29, 30, 29, 31],
  2090: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2091: [31, 31, 32, 32, 31, 30, 30, 29, 30, 29, 30, 30],
  2092: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 31],
  2093: [31, 31, 31, 32, 31, 31, 29, 30, 30, 29, 29, 31],
  2094: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2095: [31, 31, 32, 32, 31, 30, 30, 29, 30, 29, 30, 30],
  2096: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 31],
  2097: [31, 31, 31, 32, 31, 31, 29, 30, 30, 29, 30, 30],
  2098: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2099: [31, 31, 32, 32, 31, 30, 30, 29, 30, 29, 30, 30],
  2100: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 31],
};

export const BS_MIN_YEAR = 2070;
export const BS_MAX_YEAR = 2100;
/** First BS year whose months are not yet officially published. */
export const BS_PROVISIONAL_FROM = 2085;

const EPOCH_UTC = Date.UTC(2013, 3, 14); // AD 2013-04-14 = BS 2070-01-01
const DAY_MS = 86_400_000;

export const BS_MONTHS_EN = [
  'Baisakh',
  'Jestha',
  'Asar',
  'Shrawan',
  'Bhadra',
  'Asoj',
  'Kartik',
  'Mangsir',
  'Poush',
  'Magh',
  'Falgun',
  'Chaitra',
] as const;

export const BS_MONTHS_NE = [
  'वैशाख',
  'जेठ',
  'असार',
  'साउन',
  'भदौ',
  'असोज',
  'कात्तिक',
  'मंसिर',
  'पुस',
  'माघ',
  'फागुन',
  'चैत',
] as const;

const NEPALI_DIGITS = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];

export interface BsDate {
  year: number;
  /** 1–12 (1 = Baisakh). */
  month: number;
  day: number;
  /** True for years whose calendar is not yet officially published. */
  provisional: boolean;
}

/** Days in a BS month, or undefined outside the supported range. */
export function bsMonthDays(year: number, month: number): number | undefined {
  return BS_MONTH_DAYS[year]?.[month - 1];
}

/**
 * Converts a Gregorian calendar date to BS. Uses the date's calendar day in Nepal
 * (UTC+05:45), so a timestamp late in the evening UTC lands on the next Nepali day.
 * Returns null outside the supported range.
 */
export function adToBs(date: Date | string): BsDate | null {
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return null;
  const nepal = new Date(d.getTime() + (5 * 60 + 45) * 60_000);
  const dayUtc = Date.UTC(nepal.getUTCFullYear(), nepal.getUTCMonth(), nepal.getUTCDate());
  let days = Math.round((dayUtc - EPOCH_UTC) / DAY_MS);
  if (days < 0) return null;
  for (let year = BS_MIN_YEAR; year <= BS_MAX_YEAR; year++) {
    const months = BS_MONTH_DAYS[year]!;
    for (let m = 0; m < 12; m++) {
      const len = months[m]!;
      if (days < len) {
        return { year, month: m + 1, day: days + 1, provisional: year >= BS_PROVISIONAL_FROM };
      }
      days -= len;
    }
  }
  return null;
}

/** Converts a BS date to the Gregorian calendar date (UTC midnight). Null if invalid. */
export function bsToAd(year: number, month: number, day: number): Date | null {
  const len = bsMonthDays(year, month);
  if (len === undefined || !Number.isInteger(day) || day < 1 || day > len) return null;
  let days = 0;
  for (let y = BS_MIN_YEAR; y < year; y++) days += BS_MONTH_DAYS[y]!.reduce((a, b) => a + b, 0);
  for (let m = 1; m < month; m++) days += BS_MONTH_DAYS[year]![m - 1]!;
  days += day - 1;
  return new Date(EPOCH_UTC + days * DAY_MS);
}

export function toNepaliDigits(value: number | string): string {
  return String(value).replace(/[0-9]/g, (d) => NEPALI_DIGITS[Number(d)]!);
}

/** '2081 Baisakh 1' or, with `nepali`, '२०८१ वैशाख १'. Empty string when out of range. */
export function formatBs(date: Date | string, opts: { nepali?: boolean } = {}): string {
  const bs = adToBs(date);
  if (!bs) return '';
  if (opts.nepali) {
    return `${toNepaliDigits(bs.year)} ${BS_MONTHS_NE[bs.month - 1]} ${toNepaliDigits(bs.day)}`;
  }
  return `${bs.year} ${BS_MONTHS_EN[bs.month - 1]} ${bs.day}`;
}

/** ISO-like BS date 'YYYY-MM-DD' (e.g. '2081-01-01'), handy for receipts and exports. */
export function isoBs(date: Date | string): string | null {
  const bs = adToBs(date);
  if (!bs) return null;
  return `${bs.year}-${String(bs.month).padStart(2, '0')}-${String(bs.day).padStart(2, '0')}`;
}
