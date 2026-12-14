const ISRAEL_TIME = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jerusalem',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function israelParts(seconds: number): Record<string, number> {
  const parts: Record<string, number> = {};
  for (const part of ISRAEL_TIME.formatToParts(new Date(seconds * 1000))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return parts;
}

/** Israel calendar date, e.g. `2026-12-10`. */
export function israelDate(seconds: number): string {
  const { year, month, day } = israelParts(seconds);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Hour of the day in Israel, 0 to 23. */
export function israelHour(seconds: number): number {
  return israelParts(seconds).hour;
}

/** Unix time of the most recent midnight in Israel. */
export function israelDayStart(seconds: number): number {
  const { hour, minute, second } = israelParts(seconds);
  return seconds - (hour * 3600 + minute * 60 + second);
}
