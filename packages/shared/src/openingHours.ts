export type OpeningStatus = 'open' | 'closing_soon' | 'closed' | 'always_open' | 'unknown';

export interface OpeningHoursEvaluation {
  status: OpeningStatus;
  display: string;
  closesAt?: string;
  opensAt?: string;
}

export interface EvaluateOpeningHoursOptions {
  /** When true, ignore weekday rules and evaluate only time ranges. */
  ignoreWeekday?: boolean;
}

/** Spots with this many minutes (or fewer) left before closing show as "closing soon". */
export const CLOSING_SOON_MINUTES = 45;

const MAX_LENGTH = 160;
const MINUTES_PER_DAY = 24 * 60;

interface TimeRange {
  startMin: number;
  endMin: number;
  overnight: boolean;
}

interface DayRule {
  days: Set<number>;
  off: boolean;
  ranges: TimeRange[];
}

const DAY_INDEX: Record<string, number> = {
  su: 0,
  sun: 0,
  sunday: 0,
  cn: 0,
  mo: 1,
  mon: 1,
  monday: 1,
  t2: 1,
  tu: 2,
  tue: 2,
  tues: 2,
  tuesday: 2,
  t3: 2,
  we: 3,
  wed: 3,
  wednesday: 3,
  t4: 3,
  th: 4,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  t5: 4,
  fr: 5,
  fri: 5,
  friday: 5,
  t6: 5,
  sa: 6,
  sat: 6,
  saturday: 6,
  t7: 6,
};

const ALWAYS_OPEN_PATTERNS = [
  /^24\s*\/\s*7$/i,
  /^00:00\s*[-–—~]\s*24:00$/,
  /^mở\s*cả\s*ngày$/i,
  /^mo\s*ca\s*ngay$/i,
  /^24\s*h(?:ours?)?$/i,
  /^24\s*giờ$/i,
  /^open\s*24\s*(?:h|hours?)$/i,
];

const TIME_RANGE_REGEX = /(\d{1,2}):(\d{2})\s*(?:[-–—~]|\bto\b)\s*(\d{1,2}):(\d{2})/gi;

function isAlwaysOpen(text: string): boolean {
  return ALWAYS_OPEN_PATTERNS.some((pattern) => pattern.test(text));
}

function formatMinutes(totalMin: number): string {
  const normalized = ((totalMin % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const hours = Math.floor(normalized / 60);
  const minutes = normalized % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function formatRange(range: TimeRange): string {
  const endDisplay = range.endMin === MINUTES_PER_DAY ? '24:00' : formatMinutes(range.endMin);
  return `${formatMinutes(range.startMin)} – ${endDisplay}`;
}

/**
 * Normalizes raw opening hours from OSM, Goong, or manual input into a compact,
 * consistent string suitable for storage and display.
 */
export function normalizeOpeningHours(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const collapsed = raw.trim().replace(/\s+/g, ' ');
  if (collapsed.length === 0) {
    return null;
  }
  if (isAlwaysOpen(collapsed)) {
    return '24/7';
  }

  let normalized = collapsed
    .replace(/^(?:mo\s*[-–—]\s*su|daily|every\s*day)\s+/i, '')
    .replace(
      TIME_RANGE_REGEX,
      (_match, h1: string, m1: string, h2: string, m2: string) =>
        `${h1.padStart(2, '0')}:${m1} – ${h2.padStart(2, '0')}:${m2}`,
    );

  if (isAlwaysOpen(normalized)) {
    return '24/7';
  }

  normalized = normalized.trim();
  return normalized.length > MAX_LENGTH ? normalized.slice(0, MAX_LENGTH).trim() : normalized;
}

/**
 * Evaluates an opening-hours string against `now` (in the runtime's local
 * timezone) and returns a live open/closing-soon/closed status plus compact display text.
 */
export function evaluateOpeningHours(
  raw: string | null | undefined,
  now: Date = new Date(),
  options: EvaluateOpeningHoursOptions = {},
): OpeningHoursEvaluation {
  const cleaned = normalizeOpeningHours(raw);
  if (!cleaned) {
    return { status: 'unknown', display: '' };
  }
  if (cleaned === '24/7') {
    return { status: 'always_open', display: '24/7' };
  }

  const rules = parseRules(cleaned);
  const nowMin = now.getHours() * 60 + now.getMinutes();

  if (options.ignoreWeekday === true) {
    const allRanges: TimeRange[] = [];
    const seen = new Set<string>();
    for (const rule of rules) {
      if (rule.off) {
        continue;
      }
      for (const range of rule.ranges) {
        const key = `${range.startMin}-${range.endMin}-${range.overnight ? 1 : 0}`;
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        allRanges.push(range);
      }
    }
    if (allRanges.length === 0) {
      return { status: 'closed', display: cleaned };
    }

    const display = formatRanges(allRanges);

    // Overnight carry-over from the previous day.
    for (const range of allRanges) {
      if (range.overnight && nowMin < range.endMin) {
        const remaining = range.endMin - nowMin;
        return {
          status: remaining <= CLOSING_SOON_MINUTES ? 'closing_soon' : 'open',
          display,
          closesAt: formatMinutes(range.endMin),
        };
      }
    }

    for (const range of allRanges) {
      if (range.overnight) {
        if (nowMin >= range.startMin) {
          const remaining = MINUTES_PER_DAY - nowMin + range.endMin;
          return {
            status: remaining <= CLOSING_SOON_MINUTES ? 'closing_soon' : 'open',
            display,
            closesAt: formatMinutes(range.endMin),
          };
        }
      } else if (nowMin >= range.startMin && nowMin < range.endMin) {
        const remaining = range.endMin - nowMin;
        return {
          status: remaining <= CLOSING_SOON_MINUTES ? 'closing_soon' : 'open',
          display,
          closesAt: range.endMin === MINUTES_PER_DAY ? '24:00' : formatMinutes(range.endMin),
        };
      }
    }

    const nextOpen = allRanges
      .filter((range) => range.startMin > nowMin)
      .sort((a, b) => a.startMin - b.startMin)[0];

    return {
      status: 'closed',
      display,
      ...(nextOpen ? { opensAt: formatMinutes(nextOpen.startMin) } : {}),
    };
  }

  if (rules.length === 0) {
    return { status: 'unknown', display: cleaned };
  }

  const today = now.getDay();
  const yesterday = (today + 6) % 7;

  const yesterdaySchedule = resolveDaySchedule(rules, yesterday);
  const todaySchedule = resolveDaySchedule(rules, today);

  // Check if yesterday's overnight shift carries past midnight into `now`.
  if (yesterdaySchedule && !yesterdaySchedule.off) {
    for (const range of yesterdaySchedule.ranges) {
      if (range.overnight && nowMin < range.endMin) {
        const remaining = range.endMin - nowMin;
        return {
          status: remaining <= CLOSING_SOON_MINUTES ? 'closing_soon' : 'open',
          display: formatRanges(todaySchedule?.ranges ?? [range]) || cleaned,
          closesAt: formatMinutes(range.endMin),
        };
      }
    }
  }

  if (!todaySchedule || todaySchedule.off || todaySchedule.ranges.length === 0) {
    return { status: 'closed', display: cleaned };
  }

  const display = formatRanges(todaySchedule.ranges);

  for (const range of todaySchedule.ranges) {
    if (range.overnight) {
      if (nowMin >= range.startMin) {
        const remaining = MINUTES_PER_DAY - nowMin + range.endMin;
        return {
          status: remaining <= CLOSING_SOON_MINUTES ? 'closing_soon' : 'open',
          display,
          closesAt: formatMinutes(range.endMin),
        };
      }
    } else if (nowMin >= range.startMin && nowMin < range.endMin) {
      const remaining = range.endMin - nowMin;
      return {
        status: remaining <= CLOSING_SOON_MINUTES ? 'closing_soon' : 'open',
        display,
        closesAt: range.endMin === MINUTES_PER_DAY ? '24:00' : formatMinutes(range.endMin),
      };
    }
  }

  const nextOpen = todaySchedule.ranges
    .filter((range) => range.startMin > nowMin)
    .sort((a, b) => a.startMin - b.startMin)[0];

  return {
    status: 'closed',
    display,
    ...(nextOpen ? { opensAt: formatMinutes(nextOpen.startMin) } : {}),
  };
}

/**
 * Returns true when the schedule is closed all day on the given weekday
 * (0 = Sunday..6 = Saturday). Always-open, empty, and unparseable schedules
 * return false.
 */
export function isClosedAllDayOnWeekday(raw: string | null | undefined, dayOfWeek: number): boolean {
  const cleaned = normalizeOpeningHours(raw);
  if (!cleaned || cleaned === '24/7') {
    return false;
  }
  const rules = parseRules(cleaned);
  if (rules.length === 0) {
    return false;
  }
  const schedule = resolveDaySchedule(rules, dayOfWeek);
  return !schedule || schedule.off || schedule.ranges.length === 0;
}

function formatRanges(ranges: readonly TimeRange[]): string {
  return ranges.map(formatRange).join(', ');
}

function allDays(): Set<number> {
  return new Set([0, 1, 2, 3, 4, 5, 6]);
}

function parseRules(text: string): DayRule[] {
  const segments = text
    .split(';')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);

  const rules: DayRule[] = [];
  for (const segment of segments) {
    const parsed = parseSegment(segment);
    if (parsed) {
      rules.push(parsed);
    }
  }
  return rules;
}

function parseSegment(segment: string): DayRule | null {
  const timeMatchIndex = segment.search(/\d{1,2}:\d{2}/);
  const offMatch = /\boff\b|\bclosed\b|nghỉ/i.exec(segment);

  if (timeMatchIndex === -1) {
    if (!offMatch) {
      return null;
    }
    const dayPrefix = segment.slice(0, offMatch.index).trim();
    const days = dayPrefix.length > 0 ? parseDaySpec(dayPrefix) : allDays();
    if (!days || days.size === 0) {
      return null;
    }
    return { days, off: true, ranges: [] };
  }

  const dayPrefix = segment.slice(0, timeMatchIndex).trim().replace(/[:,-]+$/, '').trim();
  const timePart = segment.slice(timeMatchIndex);

  let days: Set<number>;
  if (dayPrefix.length === 0) {
    days = allDays();
  } else {
    const parsedDays = parseDaySpec(dayPrefix);
    if (!parsedDays || parsedDays.size === 0) {
      return null;
    }
    days = parsedDays;
  }

  const ranges = parseTimeRanges(timePart);
  if (ranges.length === 0) {
    return null;
  }
  return { days, off: false, ranges };
}

function parseDaySpec(spec: string): Set<number> | null {
  const tokens = spec
    .split(',')
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
  if (tokens.length === 0) {
    return null;
  }

  const days = new Set<number>();
  for (const token of tokens) {
    const rangeParts = token.split(/[-–—]/).map((part) => part.trim().toLowerCase());
    if (rangeParts.length === 1) {
      const day = DAY_INDEX[rangeParts[0] ?? ''];
      if (day === undefined) {
        return null;
      }
      days.add(day);
      continue;
    }
    if (rangeParts.length === 2) {
      const start = DAY_INDEX[rangeParts[0] ?? ''];
      const end = DAY_INDEX[rangeParts[1] ?? ''];
      if (start === undefined || end === undefined) {
        return null;
      }
      let cursor = start;
      for (let step = 0; step < 7; step += 1) {
        days.add(cursor);
        if (cursor === end) {
          break;
        }
        cursor = (cursor + 1) % 7;
      }
      continue;
    }
    return null;
  }
  return days;
}

function parseTimeRanges(timePart: string): TimeRange[] {
  const ranges: TimeRange[] = [];
  const regex = new RegExp(TIME_RANGE_REGEX.source, 'gi');
  let match = regex.exec(timePart);
  while (match !== null) {
    const h1 = Number(match[1]);
    const m1 = Number(match[2]);
    const h2 = Number(match[3]);
    const m2 = Number(match[4]);
    const validStart = h1 >= 0 && h1 <= 23 && m1 >= 0 && m1 <= 59;
    const validEnd = ((h2 >= 0 && h2 <= 23 && m2 >= 0 && m2 <= 59) || (h2 === 24 && m2 === 0));
    if (validStart && validEnd) {
      const startMin = h1 * 60 + m1;
      const endMin = h2 * 60 + m2;
      if (startMin !== endMin) {
        ranges.push({
          startMin,
          endMin,
          overnight: endMin < startMin,
        });
      }
    }
    match = regex.exec(timePart);
  }
  return ranges;
}

function resolveDaySchedule(
  rules: readonly DayRule[],
  dayOfWeek: number,
): { off: boolean; ranges: TimeRange[] } | null {
  let matched: { off: boolean; ranges: TimeRange[] } | null = null;
  for (const rule of rules) {
    if (rule.days.has(dayOfWeek)) {
      matched = { off: rule.off, ranges: rule.ranges };
    }
  }
  return matched;
}
