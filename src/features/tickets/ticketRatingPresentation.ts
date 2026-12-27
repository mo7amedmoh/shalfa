import type { SupervisorRatings } from '../../domain/ticketRatings';

export const RESPONSIBILITY_NOTE = 'المسؤول حسب تصنيف البلاغ: النظافة لمشرف النظافة، والإنذار والحريق لمقاول الأمن والسلامة، والمصاعد لمقاول المصاعد، والباقي لمشرف الصيانة. فقد تظهر المدرسة عند أكثر من مسؤول.';

export function supervisorPanels(supervisors: readonly SupervisorRatings[]) {
  return [
    { title: 'مشرفو الصيانة', rows: supervisors.filter(({ responsibility }) => responsibility === 'maintenance') },
    { title: 'مشرفو النظافة والمقاولون', rows: supervisors.filter(({ responsibility }) => responsibility !== 'maintenance') },
  ].filter(({ rows }) => rows.length > 0);
}

/** Two words per line, so long names fit under their columns. */
export function chartNameLines(name: string): string[] {
  const words = name.split(' ');
  return words.length > 2 ? [words.slice(0, 2).join(' '), words.slice(2).join(' ')] : [name];
}

export const RATED_COLOR = '#d97706';
export const SCHOOLS_COLOR = '#3a5cb0';
export const RATING_FILLS: Record<number, string> = {
  5: '#059669', 4: '#10b981', 3: '#94a3b8', 2: '#f59e0b', 1: '#e11d48',
};
export const TICKET_FORMS = { one: 'بلاغ', two: 'بلاغ', few: 'بلاغات', many: 'بلاغًا' };
export const SCHOOL_FORMS = { one: 'مدرسة', two: 'مدرسة', few: 'مدارس', many: 'مدرسة' };
