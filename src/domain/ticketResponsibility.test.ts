import { describe, expect, it } from 'vitest';
import { resolveTicketResponsible } from './ticketResponsibility';

const categories = [
  { key: 'مصاعد', responsibility: 'contractor_elevators' as const },
  { key: 'سلامة', responsibility: 'contractor_safety' as const },
  { key: 'غير مصنف', responsibility: 'none' as const },
];

describe('resolveTicketResponsible', () => {
  it('keeps elevator and safety contractors distinct', () => {
    const elevators = resolveTicketResponsible(
      { category_key: 'مصاعد', school_id: null },
      categories,
      [],
    );
    const safety = resolveTicketResponsible(
      { category_key: 'سلامة', school_id: null },
      categories,
      [],
    );

    expect(elevators).toMatchObject({
      responsibility: 'contractor_elevators',
      assignee: 'مقاول المصاعد',
      responsible: 'مقاول المصاعد',
      role: 'مقاول المصاعد',
    });
    expect(safety).toMatchObject({
      responsibility: 'contractor_safety',
      assignee: 'مقاول الأمن والسلامة',
      responsible: 'مقاول الأمن والسلامة',
      role: 'مقاول الأمن والسلامة',
    });
  });

  it('lets a layer override select either contractor independently of the category', () => {
    const result = resolveTicketResponsible(
      {
        category_key: 'مصاعد',
        responsibility_override: 'contractor_safety',
        school_id: null,
      },
      categories,
      [],
    );

    expect(result.responsible).toBe('مقاول الأمن والسلامة');
  });
});
