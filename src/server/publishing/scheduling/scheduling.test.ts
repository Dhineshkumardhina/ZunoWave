import { describe, expect, it } from 'vitest';
import {
  assertValidIanaTimezone,
  formatUtcForTimezone,
  localWallTimeToUtc,
  TimezoneValidationError,
} from './timezoneService.ts';
import { recommendDistributionSchedule } from './publishingScheduler.ts';

describe('Phase 8D Timezone & DST Engine (Unit)', () => {
  it('validates IANA timezones and rejects invalid zones', () => {
    expect(assertValidIanaTimezone('America/New_York')).toBe('America/New_York');
    expect(assertValidIanaTimezone('Asia/Kolkata')).toBe('Asia/Kolkata');
    expect(() => assertValidIanaTimezone('Mars/Olympus_Mons')).toThrowError(
      TimezoneValidationError
    );
  });

  it('converts local wall time to canonical UTC accurately', () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    const res = localWallTimeToUtc({
      localWallTime: '2026-06-15T10:30',
      userTimezone: 'Asia/Kolkata',
      now,
    });
    // Asia/Kolkata is UTC+05:30 -> 10:30 IST = 05:00 UTC
    expect(res.scheduledAtUtc.toISOString()).toBe('2026-06-15T05:00:00.000Z');
    expect(res.dstNotice).toBeNull();
    expect(res.isAmbiguous).toBe(false);
    expect(formatUtcForTimezone(res.scheduledAtUtc, 'Asia/Kolkata')).toBe(
      '2026-06-15T10:30:00'
    );
  });

  it('rejects nonexistent local times during DST spring-forward', () => {
    // 2026-03-08 02:00 -> 03:00 in America/New_York
    const now = new Date('2026-01-01T00:00:00.000Z');
    expect(() =>
      localWallTimeToUtc({
        localWallTime: '2026-03-08T02:30',
        userTimezone: 'America/New_York',
        now,
      })
    ).toThrowError(/does not exist.*DST spring-forward/i);
  });

  it('detects and disambiguates DST fall-back ambiguous local times', () => {
    // 2026-11-01 01:30 occurs twice in America/New_York (EDT UTC-4 and EST UTC-5)
    const now = new Date('2026-01-01T00:00:00.000Z');

    const earlier = localWallTimeToUtc({
      localWallTime: '2026-11-01T01:30',
      userTimezone: 'America/New_York',
      disambiguation: 'earlier',
      now,
    });
    expect(earlier.isAmbiguous).toBe(true);
    expect(earlier.dstNotice).toBe('AMBIGUOUS_FALLBACK_EARLIER');
    expect(earlier.scheduledAtUtc.toISOString()).toBe('2026-11-01T05:30:00.000Z');

    const later = localWallTimeToUtc({
      localWallTime: '2026-11-01T01:30',
      userTimezone: 'America/New_York',
      disambiguation: 'later',
      now,
    });
    expect(later.isAmbiguous).toBe(true);
    expect(later.dstNotice).toBe('AMBIGUOUS_FALLBACK_LATER');
    expect(later.scheduledAtUtc.toISOString()).toBe('2026-11-01T06:30:00.000Z');

    expect(() =>
      localWallTimeToUtc({
        localWallTime: '2026-11-01T01:30',
        userTimezone: 'America/New_York',
        disambiguation: 'reject',
        now,
      })
    ).toThrowError(/occurs twice/i);
  });

  it('rejects scheduling in the past unless allowPast is true', () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    expect(() =>
      localWallTimeToUtc({
        localWallTime: '2026-06-01T11:00',
        userTimezone: 'UTC',
        now,
      })
    ).toThrowError(/in the past/i);
  });

  it('marks schedule recommendations as advisoryOnly with Phase 9 disclaimer', () => {
    const rec = recommendDistributionSchedule({
      platforms: ['YOUTUBE', 'X'],
      userTimezone: 'America/New_York',
      startDateIso: '2026-12-25T15:00:00.000Z',
    });
    expect(rec.advisoryOnly).toBe(true);
    expect(rec.disclaimer).toMatch(/Phase 9/i);
    expect(rec.suggestions).toHaveLength(2);
    expect(rec.suggestions[0].platform).toBe('YOUTUBE');
    expect(rec.suggestions[1].platform).toBe('X');
  });
});
