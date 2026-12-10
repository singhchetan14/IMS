import { describe, expect, it } from 'vitest';
import {
  adToBs,
  BS_MAX_YEAR,
  BS_MIN_YEAR,
  BS_MONTH_DAYS,
  bsToAd,
  formatBs,
  isoBs,
  toNepaliDigits,
} from './index.js';

const ad = (s: string) => new Date(`${s}T06:00:00Z`);
const ymd = (d: Date | null) => d?.toISOString().slice(0, 10);

describe('Bikram Sambat conversion', () => {
  // New year (Baisakh 1) dates as published in Nepal's official calendars.
  const NEW_YEARS: [number, string][] = [
    [2070, '2013-04-14'],
    [2073, '2016-04-13'],
    [2077, '2020-04-13'],
    [2080, '2023-04-14'],
    [2081, '2024-04-13'],
    [2082, '2025-04-14'],
    [2083, '2026-04-14'],
  ];

  it.each(NEW_YEARS)('BS %i Baisakh 1 is AD %s', (year, iso) => {
    expect(ymd(bsToAd(year, 1, 1))).toBe(iso);
    expect(adToBs(ad(iso))).toMatchObject({ year, month: 1, day: 1 });
  });

  it('matches known festival dates', () => {
    // Ghatasthapana 2081 = Asoj 17 = 2024-10-03; Laxmi Puja 2081 = Kartik 15 = 2024-10-31.
    expect(adToBs(ad('2024-10-03'))).toMatchObject({ year: 2081, month: 6, day: 17 });
    expect(adToBs(ad('2024-10-31'))).toMatchObject({ year: 2081, month: 7, day: 15 });
    // Maha Shivaratri 2081 = Falgun 14 = 2025-02-26.
    expect(adToBs(ad('2025-02-26'))).toMatchObject({ year: 2081, month: 11, day: 14 });
    // Vijaya Dashami 2082 = Asoj 16 = 2025-10-02.
    expect(adToBs(ad('2025-10-02'))).toMatchObject({ year: 2082, month: 6, day: 16 });
  });

  it('has 365 or 366 days in every year of the table', () => {
    for (let y = BS_MIN_YEAR; y <= BS_MAX_YEAR; y++) {
      const total = BS_MONTH_DAYS[y]!.reduce((a, b) => a + b, 0);
      expect([365, 366], String(y)).toContain(total);
    }
  });

  it('round-trips every day from BS 2070 to 2100', () => {
    let day = bsToAd(BS_MIN_YEAR, 1, 1)!.getTime();
    const end = bsToAd(BS_MAX_YEAR, 12, BS_MONTH_DAYS[BS_MAX_YEAR]![11]!)!.getTime();
    let count = 0;
    for (; day <= end; day += 86_400_000, count++) {
      const bs = adToBs(new Date(day + 6 * 3_600_000))!;
      expect(bsToAd(bs.year, bs.month, bs.day)!.getTime()).toBe(day);
    }
    expect(count).toBeGreaterThan(11_000);
  });

  it('uses the Nepal calendar day for late-evening UTC timestamps', () => {
    // 2024-04-12T18:30Z is 00:15 on 13 April in Kathmandu, which is BS 2081 Baisakh 1.
    expect(adToBs(new Date('2024-04-12T18:30:00Z'))).toMatchObject({
      year: 2081,
      month: 1,
      day: 1,
    });
    expect(adToBs(new Date('2024-04-12T18:00:00Z'))).toMatchObject({ year: 2080, month: 12 });
  });

  it('flags provisional years and rejects out-of-range or invalid dates', () => {
    expect(adToBs(ad('2024-05-01'))!.provisional).toBe(false);
    expect(adToBs(bsToAd(2090, 1, 1)!)!.provisional).toBe(true);
    expect(adToBs(ad('2000-01-01'))).toBeNull();
    expect(bsToAd(2081, 2, 33)).toBeNull();
    expect(bsToAd(2101, 1, 1)).toBeNull();
  });

  it('formats in English and Nepali', () => {
    expect(formatBs(ad('2024-04-13'))).toBe('2081 Baisakh 1');
    expect(formatBs(ad('2024-04-13'), { nepali: true })).toBe('२०८१ वैशाख १');
    expect(isoBs(ad('2024-10-03'))).toBe('2081-06-17');
    expect(toNepaliDigits(2083)).toBe('२०८३');
  });
});
