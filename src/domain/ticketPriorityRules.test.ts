import { describe, expect, it } from 'vitest';
import { checkTicketPriority, normalizePriorityText } from './ticketPriorityRules';

const rules = [{
  id: 'critical-safety',
  keywords: ['ماس كهربائي', 'صعق', 'حريق', 'تسريب غاز'],
  expectedPriority: 'حرج',
}];

describe('ticket priority rules', () => {
  it('normalizes Arabic diacritics and hamza before matching', () => {
    expect(normalizePriorityText('تَسْرِيْب غاز')).toBe('تسريب غاز');
    expect(normalizePriorityText('إطفاء حريق')).toBe('اطفاء حريق');
  });

  it('flags a lower-than-expected priority', () => {
    expect(checkTicketPriority('يوجد ماس كهربائي في المبنى', 'متوسط', rules)?.message)
      .toBe('أولوية منخفضة عن المتوقع');
  });

  it('flags a critical priority without any matching rule keyword', () => {
    expect(checkTicketPriority('استبدال مصباح', 'حرج', rules)?.message)
      .toBe('أولوية قد تكون مبالغًا فيها');
  });

  it('does not flag matching critical priority', () => {
    expect(checkTicketPriority('حادث حريق', 'حرج', rules)).toBeNull();
  });
});
