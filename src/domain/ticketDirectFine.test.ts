import { describe, expect, it } from 'vitest';
import { isDirectFineTicket } from './ticketDirectFine';

const ticket = (time: string, overrides = {}) => ({
  category_key: 'كفاءة خطة النظافة',
  created_at: `2026-10-05T${time}+03:00`,
  status_raw: 'مغلق',
  ...overrides,
});

describe('isDirectFineTicket', () => {
  it.each([
    ['05:59:59', false],
    ['06:00:00', true],
    ['07:30:59', true],
    ['07:31:00', false],
    ['18:30:00', false],
  ])('checks the creation time %s in Riyadh', (time, expected) => {
    expect(isDirectFineTicket(ticket(time))).toBe(expected);
  });

  it('reads UTC timestamps as Riyadh time', () => {
    expect(isDirectFineTicket(ticket('', { created_at: '2026-10-05T03:30:00Z' }))).toBe(true);
    expect(isDirectFineTicket(ticket('', { created_at: '2026-10-05T06:30:00Z' }))).toBe(false);
  });

  it('applies to cleaning-plan tickets that are not cancelled', () => {
    expect(isDirectFineTicket(ticket('06:30:00', { category_key: 'كفاءة دورات المياة' }))).toBe(false);
    expect(isDirectFineTicket(ticket('06:30:00', { status_raw: 'ملغى' }))).toBe(false);
    expect(isDirectFineTicket(ticket('06:30:00', { status_raw: 'قيد التنفيذ' }))).toBe(true);
    expect(isDirectFineTicket(ticket('', { created_at: 'x' }))).toBe(false);
  });
});
