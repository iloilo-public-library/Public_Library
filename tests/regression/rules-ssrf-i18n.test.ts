import { describe, it, expect } from 'vitest';
import { computeOverdueFine, computeIncidentFee, CIRCULATION_RULES } from '@/lib/circulation/rules';
import { downloadBookCover } from '@/lib/storage/thumbnail';
import { COVER_NAME_RE } from '@/lib/storage';
import { PHRASES } from '@/lib/staff-i18n';

describe('Circulation Rules — Fine Math Precision', () => {
  it('computeOverdueFine: exact centavo numbers for edge day counts', () => {
    const daily = CIRCULATION_RULES.DAILY_OVERDUE_FINE_PHP;
    expect(computeOverdueFine(0)).toBe(0);
    expect(computeOverdueFine(1)).toBe(daily * 1);
    expect(computeOverdueFine(7)).toBe(daily * 7);
    expect(computeOverdueFine(30)).toBe(daily * 30);
    expect(computeOverdueFine(365)).toBe(daily * 365);
  });

  it('computeOverdueFine: no floating-point drift — uses integer math then toFixed(2) via Number()', () => {
    for (let days = 0; days <= 100; days++) {
      const fine = computeOverdueFine(days);
      const expected = Number((CIRCULATION_RULES.DAILY_OVERDUE_FINE_PHP * days).toFixed(2));
      expect(fine).toBe(expected);
    }
  });

  it('computeIncidentFee: returns LOST_FEE_PHP when cost_price is null or lower', () => {
    expect(computeIncidentFee('lost', null)).toBe(CIRCULATION_RULES.LOST_FEE_PHP);
    expect(computeIncidentFee('lost', 100)).toBe(CIRCULATION_RULES.LOST_FEE_PHP);
    expect(computeIncidentFee('damaged', null)).toBe(CIRCULATION_RULES.DAMAGED_FEE_PHP);
    expect(computeIncidentFee('damaged', 100)).toBe(CIRCULATION_RULES.DAMAGED_FEE_PHP);
  });

  it('computeIncidentFee: returns cost_price when higher than LOST_FEE_PHP', () => {
    const highCost = CIRCULATION_RULES.LOST_FEE_PHP + 100;
    expect(computeIncidentFee('lost', highCost)).toBe(highCost);
    expect(computeIncidentFee('damaged', highCost)).toBe(CIRCULATION_RULES.DAMAGED_FEE_PHP);
  });
});

describe('Storage — SSRF & Path Traversal Protection', () => {
  it('COVER_NAME_RE rejects path traversal sequences', () => {
    expect(COVER_NAME_RE.test('../../etc/passwd')).toBe(false);
    expect(COVER_NAME_RE.test('..\\windows\\system32')).toBe(false);
    expect(COVER_NAME_RE.test('a/b/c')).toBe(false);
    expect(COVER_NAME_RE.test('abc')).toBe(false);
  });

  it('COVER_NAME_RE only allows 32-char hex + valid extension', () => {
    expect(COVER_NAME_RE.test('a'.repeat(32) + '.png')).toBe(true);
    expect(COVER_NAME_RE.test('a'.repeat(32) + '.jpg')).toBe(true);
    expect(COVER_NAME_RE.test('a'.repeat(32) + '.webp')).toBe(true);
    expect(COVER_NAME_RE.test('a'.repeat(31) + '.png')).toBe(false);
    expect(COVER_NAME_RE.test('a'.repeat(33) + '.png')).toBe(false);
    expect(COVER_NAME_RE.test('g'.repeat(32) + '.png')).toBe(false);
  });

  it('downloadBookCover returns null for invalid filenames (no SSRF)', async () => {
    // The function validates filename via COVER_NAME_RE and returns null for invalid
    const result = await downloadBookCover('../../etc/passwd');
    expect(result).toBeNull();

    const result2 = await downloadBookCover('http://127.0.0.1/secret');
    expect(result2).toBeNull();

    const result3 = await downloadBookCover('https://169.254.169.254/latest/meta-data');
    expect(result3).toBeNull();
  });

  it('downloadBookCover returns null for absolute URLs passed as filename', async () => {
    await expect(downloadBookCover('http://127.0.0.1/secret')).resolves.toBeNull();
    await expect(downloadBookCover('https://169.254.169.254/latest/meta-data')).resolves.toBeNull();
    await expect(downloadBookCover('file:///etc/passwd')).resolves.toBeNull();
  });
});

describe('i18n — Staff Phrase Parity (EN, Filipino, Hiligaynon)', () => {
  it('has zero missing or empty translations', () => {
    let emptyFilipino = 0;
    let emptyHiligaynon = 0;

    for (const [en, fil, hil] of PHRASES) {
      if (!fil || fil.trim() === '') {
        emptyFilipino++;
        console.log('EMPTY FILIPINO:', en);
      }
      if (!hil || hil.trim() === '') {
        emptyHiligaynon++;
        console.log('EMPTY HILIGAYNON:', en);
      }
    }

    expect(emptyFilipino).toBe(0);
    expect(emptyHiligaynon).toBe(0);
  });

  it('every phrase tuple has exactly 3 non-empty strings', () => {
    for (const [en, fil, hil] of PHRASES) {
      expect(typeof en).toBe('string');
      expect(typeof fil).toBe('string');
      expect(typeof hil).toBe('string');
      expect(en.trim().length).toBeGreaterThan(0);
      expect(fil.trim().length).toBeGreaterThan(0);
      expect(hil.trim().length).toBeGreaterThan(0);
    }
  });

  it('phrase count matches expected minimum', () => {
    expect(PHRASES.length).toBeGreaterThanOrEqual(160);
  });
});