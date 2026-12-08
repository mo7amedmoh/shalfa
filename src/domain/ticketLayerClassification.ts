import { normalizeTicketText } from './ticketAnalysis';

export interface TicketLayerCategory {
  id: string;
  key: string;
}

export interface TicketLayerCategoryMapping {
  kind: 'layer2' | 'layer3';
  raw_key: string;
  category_id: string | null;
  override_category_id: string | null;
  responsibility_override: 'maintenance' | 'cleaning' | 'contractor_elevators' | 'contractor_safety' | null;
}

export interface TicketLayerKeys {
  layer2_key: string | null;
  layer3_key: string | null;
}

export function resolveTicketLayerCategory(
  ticket: TicketLayerKeys,
  mappings: readonly TicketLayerCategoryMapping[],
  categories: readonly TicketLayerCategory[],
): { categoryKey: string; responsibilityOverride: TicketLayerCategoryMapping['responsibility_override'] } {
  const layer3Mapping = ticket.layer3_key
    ? mappings.find(({ kind, raw_key }) => kind === 'layer3' && raw_key === ticket.layer3_key)
    : undefined;
  const layer2Mapping = ticket.layer2_key
    ? mappings.find(({ kind, raw_key }) => kind === 'layer2' && raw_key === ticket.layer2_key)
    : undefined;
  const hasUnknownText = Boolean(ticket.layer3_key && !layer3Mapping)
    || Boolean(ticket.layer2_key && !layer2Mapping);
  const uncategorized = categories.find(({ key }) => (
    normalizeTicketText(key) === normalizeTicketText('غير مصنف')
  ));

  if (hasUnknownText) {
    if (!uncategorized) throw new Error('فئة «غير مصنف» غير موجودة.');
    return { categoryKey: uncategorized.key, responsibilityOverride: null };
  }

  const mapping = layer3Mapping ?? layer2Mapping;
  const categoryId = mapping?.override_category_id ?? mapping?.category_id;
  const category = categories.find(({ id }) => id === categoryId)
    ?? categories.find(({ key }) => (
      normalizeTicketText(key) === normalizeTicketText(ticket.layer3_key ?? '')
      || normalizeTicketText(key) === normalizeTicketText(ticket.layer2_key ?? '')
    ))
    ?? uncategorized;
  if (!category) throw new Error('تعذر تحديد فئة البلاغ.');
  return { categoryKey: category.key, responsibilityOverride: mapping?.responsibility_override ?? null };
}
