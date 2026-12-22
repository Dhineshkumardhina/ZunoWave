export type DstDisambiguation = 'earlier' | 'later' | 'reject';

export type DstNotice =
  | 'AMBIGUOUS_FALLBACK_EARLIER'
  | 'AMBIGUOUS_FALLBACK_LATER'
  | null;

export interface ResolvedScheduleTime {
  scheduledAtUtc: Date;
  userTimezone: string;
  localWallTime: string;
  dstNotice: DstNotice;
  isAmbiguous: boolean;
}

export class TimezoneValidationError extends Error {
  public readonly code:
    | 'INVALID_TIMEZONE'
    | 'INVALID_LOCAL_TIME'
    | 'NONEXISTENT_DST_TIME'
    | 'AMBIGUOUS_DST_TIME'
    | 'PAST_SCHEDULE_TIME';
  public readonly statusCode = 400;

  constructor(
    code: TimezoneValidationError['code'],
    message: string
  ) {
    super(message);
    this.name = 'TimezoneValidationError';
    this.code = code;
  }
}

export function assertValidIanaTimezone(timeZone: string): string {
  const trimmed = timeZone?.trim();
  if (!trimmed) {
    throw new TimezoneValidationError('INVALID_TIMEZONE', 'IANA timezone is required.');
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return trimmed;
  } catch {
    throw new TimezoneValidationError(
      'INVALID_TIMEZONE',
      `Invalid IANA timezone: "${timeZone}".`
    );
  }
}

interface WallClockParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function parseLocalWallTime(localWallTime: string): {
  parts: WallClockParts;
  normalized: string;
} {
  const match = localWallTime
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) {
    throw new TimezoneValidationError(
      'INVALID_LOCAL_TIME',
      `Invalid localWallTime format "${localWallTime}". Expected YYYY-MM-DDTHH:mm or YYYY-MM-DDTHH:mm:ss.`
    );
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    throw new TimezoneValidationError(
      'INVALID_LOCAL_TIME',
      `Out-of-range date/time component in "${localWallTime}".`
    );
  }

  // Verify calendar validity (e.g. reject Feb 30)
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new TimezoneValidationError(
      'INVALID_LOCAL_TIME',
      `Nonexistent calendar date in "${localWallTime}".`
    );
  }

  const pad = (n: number) => String(n).padStart(2, '0');
  const normalized = `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}`;
  return {
    parts: { year, month, day, hour, minute, second },
    normalized,
  };
}

function getWallEpochMs(utcMs: number, formatter: Intl.DateTimeFormat): number {
  const parts = formatter.formatToParts(new Date(utcMs));
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = Number(part.value);
    }
  }
  const hour = map.hour === 24 ? 0 : map.hour;
  return Date.UTC(map.year, map.month - 1, map.day, hour, map.minute, map.second);
}

/**
 * Converts a local wall-clock timestamp in an IANA timezone into canonical UTC,
 * validating DST spring-forward gaps (nonexistent times) and fall-back folds (ambiguous times).
 */
export function localWallTimeToUtc(params: {
  localWallTime: string;
  userTimezone: string;
  disambiguation?: DstDisambiguation;
  allowPast?: boolean;
  now?: Date;
}): ResolvedScheduleTime {
  const userTimezone = assertValidIanaTimezone(params.userTimezone);
  const { parts, normalized } = parseLocalWallTime(params.localWallTime);
  const disambiguation = params.disambiguation ?? 'earlier';
  const now = params.now ?? new Date();

  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: userTimezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  const targetWallMs = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  );

  // Initial offset estimate
  const offset0 = getWallEpochMs(targetWallMs, formatter) - targetWallMs;
  const centerGuess = targetWallMs - offset0;

  // Probe around centerGuess to discover all valid UTC instants mapping to targetWallMs
  const probeOffsetsMs = [-7200_000, -3600_000, -1800_000, 0, 1800_000, 3600_000, 7200_000];
  const matchedUtcMs = new Set<number>();

  for (const delta of probeOffsetsMs) {
    let candidate = centerGuess + delta;
    for (let i = 0; i < 3; i++) {
      const wallAtCand = getWallEpochMs(candidate, formatter);
      candidate += targetWallMs - wallAtCand;
    }
    if (getWallEpochMs(candidate, formatter) === targetWallMs) {
      matchedUtcMs.add(candidate);
    }
  }

  const sortedMatches = Array.from(matchedUtcMs).sort((a, b) => a - b);

  if (sortedMatches.length === 0) {
    throw new TimezoneValidationError(
      'NONEXISTENT_DST_TIME',
      `Local time "${normalized}" does not exist in timezone "${userTimezone}" due to a DST spring-forward transition.`
    );
  }

  let chosenMs = sortedMatches[0];
  let dstNotice: DstNotice = null;
  const isAmbiguous = sortedMatches.length > 1;

  if (isAmbiguous) {
    if (disambiguation === 'reject') {
      throw new TimezoneValidationError(
        'AMBIGUOUS_DST_TIME',
        `Local time "${normalized}" occurs twice in timezone "${userTimezone}" due to a DST fall-back transition. Specify disambiguation ("earlier" or "later").`
      );
    }
    if (disambiguation === 'later') {
      chosenMs = sortedMatches[sortedMatches.length - 1];
      dstNotice = 'AMBIGUOUS_FALLBACK_LATER';
    } else {
      chosenMs = sortedMatches[0];
      dstNotice = 'AMBIGUOUS_FALLBACK_EARLIER';
    }
  }

  const scheduledAtUtc = new Date(chosenMs);

  if (!params.allowPast && scheduledAtUtc.getTime() <= now.getTime()) {
    throw new TimezoneValidationError(
      'PAST_SCHEDULE_TIME',
      `Scheduled time ${scheduledAtUtc.toISOString()} (${normalized} ${userTimezone}) is in the past.`
    );
  }

  return {
    scheduledAtUtc,
    userTimezone,
    localWallTime: normalized,
    dstNotice,
    isAmbiguous,
  };
}

export function formatUtcForTimezone(utcDate: Date, userTimezone: string): string {
  const tz = assertValidIanaTimezone(userTimezone);
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(utcDate);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }
  const hour = map.hour === '24' ? '00' : map.hour;
  return `${map.year}-${map.month}-${map.day}T${hour}:${map.minute}:${map.second}`;
}
