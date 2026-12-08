import { describe, expect, it } from 'vitest';
import { resolveTicketLayerCategory } from './ticketLayerClassification';

const categories = [
  { id: 'maintenance', key: 'صيانة' },
  { id: 'uncategorized', key: 'غير مصنف' },
];

describe('resolveTicketLayerCategory', () => {
  it('classifies any ticket with an unknown layer text as uncategorized', () => {
    const result = resolveTicketLayerCategory(
      { layer2_key: 'اعمال الصيانة', layer3_key: 'نص جديد' },
      [{
        kind: 'layer2',
        raw_key: 'اعمال الصيانة',
        category_id: 'maintenance',
        override_category_id: null,
        responsibility_override: null,
      }],
      categories,
    );

    expect(result).toEqual({ categoryKey: 'غير مصنف', responsibilityOverride: null });
  });

  it('uses the linked layer category and responsibility override after mapping', () => {
    const result = resolveTicketLayerCategory(
      { layer2_key: 'اعمال الصيانة', layer3_key: 'نص جديد' },
      [
        {
          kind: 'layer2',
          raw_key: 'اعمال الصيانة',
          category_id: 'maintenance',
          override_category_id: null,
          responsibility_override: null,
        },
        {
          kind: 'layer3',
          raw_key: 'نص جديد',
          category_id: 'uncategorized',
          override_category_id: 'maintenance',
          responsibility_override: 'cleaning',
        },
      ],
      categories,
    );

    expect(result).toEqual({ categoryKey: 'صيانة', responsibilityOverride: 'cleaning' });
  });

  it('preserves the two contractor overrides independently', () => {
    const result = resolveTicketLayerCategory(
      { layer2_key: null, layer3_key: 'صيانة المصاعد' },
      [{
        kind: 'layer3',
        raw_key: 'صيانة المصاعد',
        category_id: 'uncategorized',
        override_category_id: 'uncategorized',
        responsibility_override: 'contractor_elevators',
      }],
      categories,
    );

    expect(result).toEqual({
      categoryKey: 'غير مصنف',
      responsibilityOverride: 'contractor_elevators',
    });
  });
});
