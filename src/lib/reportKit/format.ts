const reportLocale = 'ar-SA-u-ca-gregory-nu-latn';

function parseReportDate(value: string | Date): Date {
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) throw new RangeError('Report date must be valid.');
    return value;
  }
  const date = new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value.slice(0, 10)) {
    throw new RangeError('Report date must be a valid ISO calendar date.');
  }
  return date;
}

function dateParts(date: Date, options: Intl.DateTimeFormatOptions): Record<string, string> {
  return Object.fromEntries(new Intl.DateTimeFormat(reportLocale, options)
    .formatToParts(date)
    .map(({ type, value }) => [type, value]));
}

export function formatReportDate(value: string | Date): string {
  const parts = dateParts(parseReportDate(value), {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return `${parts.day}/${parts.month}/${parts.year}`;
}

export function formatReportDateTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new RangeError('Report date-time must be valid.');
  const parts = dateParts(date, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}

export function formatReportMonth(value: string): string {
  const date = parseReportDate(`${value}-01`);
  const parts = dateParts(date, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return `${parts.month} ${parts.year}`;
}
