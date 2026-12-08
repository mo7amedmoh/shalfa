export const OPEN_TICKET_COLUMNS = [
  'البلاغ',
  'التصنيف والوصف',
  'المدرسة',
  'الأولوية',
  'الوقت المتبقي وحالة SLA',
  'حالة SLM',
] as const;

export type OpenTicketColumn = (typeof OPEN_TICKET_COLUMNS)[number];

export const OPEN_TICKET_EXPORT_COLUMNS = [
  'معرّف البلاغ',
  'التاريخ',
  'المدرسة',
  'الرقم الوزاري',
  'المسؤول',
  'التصنيف',
  'الوصف',
  'الأولوية',
  'الوقت المتبقي',
  'حالة SLA',
  'حالة SLM',
] as const;

export type OpenTicketExportColumn = (typeof OPEN_TICKET_EXPORT_COLUMNS)[number];

export interface OpenTicketColumnSetting {
  label: OpenTicketColumn;
  visible: boolean;
}

const columnSet = new Set<string>(OPEN_TICKET_COLUMNS);

export function defaultOpenTicketColumnSettings(): OpenTicketColumnSetting[] {
  return OPEN_TICKET_COLUMNS.map((label) => ({ label, visible: label !== 'حالة SLM' }));
}

export function normalizeOpenTicketColumnSettings(value: unknown): OpenTicketColumnSetting[] {
  if (!Array.isArray(value)) return defaultOpenTicketColumnSettings();

  const settings: OpenTicketColumnSetting[] = [];
  const seen = new Set<OpenTicketColumn>();
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as { label?: unknown; visible?: unknown };
    if (typeof candidate.label !== 'string' || !columnSet.has(candidate.label)) continue;
    const label = candidate.label as OpenTicketColumn;
    if (seen.has(label)) continue;
    seen.add(label);
    settings.push({
      label,
      visible: label === 'البلاغ'
        || (label === 'حالة SLM' ? candidate.visible === true : candidate.visible !== false),
    });
  }

  for (const label of OPEN_TICKET_COLUMNS) {
    if (seen.has(label)) continue;
    settings.push({ label, visible: label !== 'حالة SLM' });
  }

  return settings;
}

export function moveOpenTicketColumn(
  settings: readonly OpenTicketColumnSetting[],
  index: number,
  direction: -1 | 1,
): OpenTicketColumnSetting[] {
  const target = index + direction;
  if (index < 0 || target < 0 || target >= settings.length) return [...settings];
  const next = [...settings];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}
