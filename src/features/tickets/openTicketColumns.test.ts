import { describe, expect, it } from 'vitest';
import {
  defaultOpenTicketColumnSettings,
  moveOpenTicketColumn,
  normalizeOpenTicketColumnSettings,
} from './openTicketColumns';

describe('open ticket column settings', () => {
  it('keeps the ticket column visible, hides SLM by default, and restores missing columns', () => {
    const settings = normalizeOpenTicketColumnSettings([
      { label: 'البلاغ', visible: false },
      { label: 'المدرسة', visible: false },
      { label: 'عمود غير معروف', visible: true },
    ]);

    expect(settings[0]).toEqual({ label: 'البلاغ', visible: true });
    expect(settings.find(({ label }) => label === 'المدرسة')).toEqual({ label: 'المدرسة', visible: false });
    expect(settings.find(({ label }) => label === 'حالة SLM')).toEqual({ label: 'حالة SLM', visible: false });
    expect(settings).toHaveLength(defaultOpenTicketColumnSettings().length);
  });

  it('keeps SLM optional when explicitly enabled', () => {
    const settings = normalizeOpenTicketColumnSettings([
      { label: 'حالة SLM', visible: true },
    ]);

    expect(settings.find(({ label }) => label === 'حالة SLM')).toEqual({ label: 'حالة SLM', visible: true });
  });

  it('moves columns while retaining visibility settings', () => {
    const settings = defaultOpenTicketColumnSettings();
    settings[1].visible = false;

    expect(moveOpenTicketColumn(settings, 1, -1).slice(0, 2)).toEqual([
      { label: 'التصنيف والوصف', visible: false },
      { label: 'البلاغ', visible: true },
    ]);
    expect(moveOpenTicketColumn(settings, 0, -1)).toEqual(settings);
  });
});
