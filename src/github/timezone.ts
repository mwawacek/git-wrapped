export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0');
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** Building a formatter costs far more than using one, and every commit of a run shares the zone. */
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** "2026-12-10T10:57:02Z" + "Europe/Berlin" -> "2026-12-10T11:57:02+01:00" */
export function toZonedIso(utcIso: string, timeZone: string): string {
  const instant = new Date(utcIso).getTime();
  const formatter = formatterFor(timeZone);
  const parts = {} as Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', number>;
  for (const part of formatter.formatToParts(new Date(instant))) {
    if (['year', 'month', 'day', 'hour', 'minute', 'second'].includes(part.type)) {
      parts[part.type as keyof typeof parts] = Number(part.value);
    }
  }
  const wallClockAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  // Drop milliseconds so the offset is a whole number of minutes.
  const offsetMinutes = Math.round((wallClockAsUtc - Math.floor(instant / 1000) * 1000) / 60000);
  const sign = offsetMinutes < 0 ? '-' : '+';
  const abs = Math.abs(offsetMinutes);
  return (
    `${pad(parts.year, 4)}-${pad(parts.month)}-${pad(parts.day)}` +
    `T${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

/** The UTC bounds of a calendar year, as GitHub's contribution queries take them. */
export function yearBounds(year: number): { from: string; to: string } {
  return { from: `${year}-01-01T00:00:00Z`, to: `${year}-12-31T23:59:59Z` };
}
