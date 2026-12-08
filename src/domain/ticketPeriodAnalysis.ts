import { ticketStatusGroup, type TicketStatusGroup } from './ticketImport';
import {
  calculateOpenTicketSla,
  type TicketCategorySlaSetting,
  type TicketPrioritySlaSetting,
  type TicketSlaRecord,
} from './ticketSla';
import type { CurrentSchoolSupervisors } from './schoolSupervisors';
import { normalizeTicketText } from './ticketAnalysis';
import { resolveTicketResponsible, TICKET_RESPONSIBLE_LABELS } from './ticketResponsibility';
import {
  countEligibleSchoolsForSupervisor,
  type SupervisorEligibleSchoolSource,
} from './planEligibility';

export interface TicketPeriodRecord extends TicketSlaRecord {
  slm_raw: string;
  resolved_at?: string | null;
  school_name?: string | null;
  school_neighbourhood?: string | null;
  school_no_raw?: string | null;
}

export interface TicketSchoolInfo {
  id: string;
  name: string;
}

export interface TicketResponsibleCompliance {
  responsible: string;
  total: number;
  open: number;
  closed: number;
  breached: number;
  compliancePercent: number | null;
}

export interface TicketResponsibilityGroupCompliance {
  id: 'maintenance' | 'cleaning' | 'contractor_safety' | 'contractor_elevators' | 'unassigned';
  label: string;
  total: number;
  breached: number;
  compliancePercent: number | null;
  supervisorCount: number;
}

export interface TicketSchoolCount {
  schoolId: string | null;
  schoolName: string;
  supervisor: string;
  count: number;
}

export interface RepeatedTicketGroup {
  schoolId: string | null;
  schoolName: string;
  category: string;
  count: number;
  ticketIds: string[];
}

export interface BreachedTicketBySchool {
  schoolId: string | null;
  schoolName: string;
  count: number;
}

export interface BreachedTicketByCategory {
  category: string;
  count: number;
}

export interface TicketBreachedAnalysis {
  bySchool: BreachedTicketBySchool[];
  byCategory: BreachedTicketByCategory[];
}

export interface SupervisorTicketLoad {
  supervisor: string;
  schoolCount: number;
  ticketCount: number;
  ticketsPerSchool: number | null;
}

export const REPEAT_TICKET_WINDOW_DAYS = 30;

export interface TicketAnalysisDateRange {
  fromDate: string;
  toDate: string;
}

export interface TicketPeriodAnalysis {
  total: number;
  open: number;
  closed: number;
  breached: number;
  priorityCounts: Record<string, number>;
  compliancePercent: number | null;
}

export interface TicketPeriodComparison {
  totalDelta: number;
  openDelta: number;
  closedDelta: number;
  breachedDelta: number;
  complianceDelta: number | null;
  manualResolvedDelta?: number;
}

export function getPreviousTicketPeriodRange(
  range: TicketAnalysisDateRange,
): TicketAnalysisDateRange {
  const startMatch = range.fromDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const endMatch = range.toDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!startMatch || !endMatch) throw new Error('تاريخ الفترة غير صالح.');
  const start = new Date(Date.UTC(Number(startMatch[1]), Number(startMatch[2]) - 1, Number(startMatch[3])));
  const end = new Date(Date.UTC(Number(endMatch[1]), Number(endMatch[2]) - 1, Number(endMatch[3])));
  if (
    start.toISOString().slice(0, 10) !== range.fromDate
    || end.toISOString().slice(0, 10) !== range.toDate
  ) throw new Error('تاريخ الفترة غير صالح.');
  if (start.getTime() > end.getTime()) {
    throw new Error('تاريخ بداية الفترة يجب ألا يتجاوز تاريخ نهايتها.');
  }
  const startsAtMonthBeginning = start.getUTCDate() === 1;
  const endsAtMonthEnd = end.getUTCDate() === new Date(Date.UTC(
    end.getUTCFullYear(),
    end.getUTCMonth() + 1,
    0,
  )).getUTCDate();
  if (startsAtMonthBeginning && endsAtMonthEnd) {
    const previousMonth = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 0));
    const previousMonthStart = new Date(Date.UTC(
      previousMonth.getUTCFullYear(),
      previousMonth.getUTCMonth(),
      1,
    ));
    return {
      fromDate: previousMonthStart.toISOString().slice(0, 10),
      toDate: previousMonth.toISOString().slice(0, 10),
    };
  }
  const inclusiveDays = Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1;
  const previousEnd = new Date(start.getTime() - 86_400_000);
  const previousStart = new Date(previousEnd.getTime() - (inclusiveDays - 1) * 86_400_000);
  return {
    fromDate: previousStart.toISOString().slice(0, 10),
    toDate: previousEnd.toISOString().slice(0, 10),
  };
}

export function compareTicketPeriodAnalysis(
  current: TicketPeriodAnalysis,
  previous: TicketPeriodAnalysis | null,
): TicketPeriodComparison {
  if (!previous) {
    return {
      totalDelta: 0,
      openDelta: 0,
      closedDelta: 0,
      breachedDelta: 0,
      complianceDelta: null,
    };
  }
  return {
    totalDelta: current.total - previous.total,
    openDelta: current.open - previous.open,
    closedDelta: current.closed - previous.closed,
    breachedDelta: current.breached - previous.breached,
    complianceDelta: current.compliancePercent === null || previous.compliancePercent === null
      ? null
      : current.compliancePercent - previous.compliancePercent,
  };
}

export interface MonthlyTicketCompliance {
  month: string;
  total: number;
  breached: number;
  compliancePercent: number | null;
}

export interface WeeklyTicketCompliance {
  week: string;
  total: number;
  breached: number;
  compliancePercent: number | null;
}

export interface TicketCategoryCompliance {
  category: string;
  total: number;
  breached: number;
  compliancePercent: number | null;
}

export interface TicketHeatmapCell {
  dayIndex: number;
  hour: number;
  count: number;
  breached: number;
}

export interface TicketHeatmapAnalysis {
  cells: TicketHeatmapCell[];
  peakHour: { hour: number; count: number } | null;
  peakDay: { dayIndex: number; dayLabel: string; count: number } | null;
  fridayCount: number;
}

export interface TicketLocationBreakdown {
  name: string;
  total: number;
  breached: number;
  breachPercent: number;
}

export interface TicketKpiCompliance {
  total: number;
  breached: number;
  compliancePercent: number | null;
}

interface ClassifiedTicket {
  ticket: TicketPeriodRecord;
  month: string;
  group: TicketStatusGroup;
  priority: string;
  breached: boolean;
}

function parseDateBoundary(date: string, label: string): Date {
  const match = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) throw new Error(`تاريخ ${label} غير صالح؛ استخدم الصيغة YYYY-MM-DD.`);

  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year
    || check.getUTCMonth() !== month - 1
    || check.getUTCDate() !== day
  ) throw new Error(`تاريخ ${label} غير صالح.`);

  return new Date(`${date}T00:00:00+03:00`);
}

function getCreatedAt(ticket: TicketPeriodRecord): Date {
  const createdAt = ticket.created_at instanceof Date
    ? new Date(ticket.created_at.getTime())
    : new Date(ticket.created_at);
  if (Number.isNaN(createdAt.getTime())) {
    throw new Error(`تاريخ إنشاء البلاغ ${ticket.id} غير صالح.`);
  }
  return createdAt;
}

function riyadhMonth(date: Date): string {
  return new Date(date.getTime() + 3 * 60 * 60 * 1000).toISOString().slice(0, 7);
}

function getPeriodTickets(
  tickets: readonly TicketPeriodRecord[],
  range: TicketAnalysisDateRange,
): Array<{ ticket: TicketPeriodRecord; createdAt: Date }> {
  const start = parseDateBoundary(range.fromDate, 'البداية');
  const endDate = parseDateBoundary(range.toDate, 'النهاية');
  if (start.getTime() > endDate.getTime()) {
    throw new Error('تاريخ بداية الفترة يجب ألا يتجاوز تاريخ نهايتها.');
  }
  const endExclusive = new Date(endDate.getTime() + 24 * 60 * 60 * 1000);

  return tickets.flatMap((ticket) => {
    const createdAt = getCreatedAt(ticket);
    if (createdAt < start || createdAt >= endExclusive) return [];
    return [{ ticket, createdAt }];
  });
}

function classifyPeriodTickets(
  tickets: readonly TicketPeriodRecord[],
  range: TicketAnalysisDateRange,
  priorities: readonly TicketPrioritySlaSetting[],
  categories: readonly TicketCategorySlaSetting[],
  currentSupervisors: readonly CurrentSchoolSupervisors[],
  now: Date,
  treatManualResolvedAsClosed = true,
): ClassifiedTicket[] {
  const included = getPeriodTickets(tickets, range)
    .map(({ ticket, createdAt }) => ({
      ticket,
      createdAt,
      group: treatManualResolvedAsClosed && ticket.manual_resolved ? 'closed' : ticketStatusGroup(ticket.status_raw),
    }))
    .filter(({ group }) => group !== 'cancelled');
  const openSlaById = new Map(calculateOpenTicketSla(
    included.filter(({ group }) => group === 'open').map(({ ticket }) => ticket),
    priorities,
    categories,
    currentSupervisors,
    now,
  ).map(({ ticketId, slaStatus }) => [ticketId, slaStatus]));

  return included.map(({ ticket, createdAt, group }) => ({
    ticket,
    month: riyadhMonth(createdAt),
    group,
    priority: ticket.priority_key.trim() || 'غير محدد',
    breached: treatManualResolvedAsClosed && ticket.manual_resolved
      ? false
      : group === 'closed'
      ? normalizeTicketText(ticket.slm_raw) === normalizeTicketText('تم اختراقه')
      : openSlaById.get(ticket.id) === 'مخترق',
  }));
}

export function calculateTicketComplianceBeforeManualExceptions(
  tickets: readonly TicketPeriodRecord[],
  range: TicketAnalysisDateRange,
  priorities: readonly TicketPrioritySlaSetting[],
  categories: readonly TicketCategorySlaSetting[],
  currentSupervisors: readonly CurrentSchoolSupervisors[],
  now: Date = new Date(),
): { total: number; breached: number; compliancePercent: number | null } {
  const classified = classifyPeriodTickets(
    tickets,
    range,
    priorities,
    categories,
    currentSupervisors,
    now,
    false,
  );
  const total = classified.length;
  const breached = classified.filter(({ breached: isBreached }) => isBreached).length;
  return {
    total,
    breached,
    compliancePercent: total ? ((total - breached) / total) * 100 : null,
  };
}

export function calculateClosedTicketResolutionAverageHours(
  tickets: readonly TicketPeriodRecord[],
): number | null {
  const durations: number[] = [];
  for (const ticket of tickets) {
    if (ticket.manual_resolved || ticketStatusGroup(ticket.status_raw) !== 'closed') continue;
    if (!ticket.resolved_at) continue;
    const createdAt = ticket.created_at instanceof Date
      ? ticket.created_at.getTime()
      : Date.parse(ticket.created_at);
    const resolvedAt = Date.parse(ticket.resolved_at);
    if (!Number.isFinite(createdAt) || !Number.isFinite(resolvedAt) || resolvedAt < createdAt) continue;
    durations.push((resolvedAt - createdAt) / 3_600_000);
  }
  if (!durations.length) return null;
  return durations.reduce((sum, duration) => sum + duration, 0) / durations.length;
}

export function analyzeTicketsByPeriod(
  tickets: readonly TicketPeriodRecord[],
  range: TicketAnalysisDateRange,
  priorities: readonly TicketPrioritySlaSetting[],
  categories: readonly TicketCategorySlaSetting[],
  currentSupervisors: readonly CurrentSchoolSupervisors[],
  now: Date = new Date(),
): TicketPeriodAnalysis {
  const classified = classifyPeriodTickets(
    tickets,
    range,
    priorities,
    categories,
    currentSupervisors,
    now,
  );
  const priorityCounts: Record<string, number> = Object.fromEntries(
    priorities.map(({ key }) => [key, 0]),
  );
  for (const ticket of classified) {
    priorityCounts[ticket.priority] = (priorityCounts[ticket.priority] ?? 0) + 1;
  }

  const total = classified.length;
  const breached = classified.filter(({ breached: isBreached }) => isBreached).length;
  return {
    total,
    open: classified.filter(({ group }) => group === 'open').length,
    closed: classified.filter(({ group }) => group === 'closed').length,
    breached,
    priorityCounts,
    compliancePercent: total ? ((total - breached) / total) * 100 : null,
  };
}

export function calculateMonthlyTicketCompliance(
  tickets: readonly TicketPeriodRecord[],
  range: TicketAnalysisDateRange,
  priorities: readonly TicketPrioritySlaSetting[],
  categories: readonly TicketCategorySlaSetting[],
  currentSupervisors: readonly CurrentSchoolSupervisors[],
  now: Date = new Date(),
): MonthlyTicketCompliance[] {
  const classified = classifyPeriodTickets(
    tickets,
    range,
    priorities,
    categories,
    currentSupervisors,
    now,
  );
  const monthly = new Map<string, { total: number; breached: number }>();
  for (const ticket of classified) {
    const counts = monthly.get(ticket.month) ?? { total: 0, breached: 0 };
    counts.total += 1;
    if (ticket.breached) counts.breached += 1;
    monthly.set(ticket.month, counts);
  }

  const cursor = parseDateBoundary(range.fromDate, 'البداية');
  const end = parseDateBoundary(range.toDate, 'النهاية');
  const monthCursor = new Date(Date.UTC(
    cursor.getUTCFullYear(),
    cursor.getUTCMonth(),
    1,
  ));
  const finalMonth = riyadhMonth(end);
  const result: MonthlyTicketCompliance[] = [];
  while (monthCursor.toISOString().slice(0, 7) <= finalMonth) {
    const month = monthCursor.toISOString().slice(0, 7);
    const counts = monthly.get(month) ?? { total: 0, breached: 0 };
    result.push({
      month,
      total: counts.total,
      breached: counts.breached,
      compliancePercent: counts.total
        ? ((counts.total - counts.breached) / counts.total) * 100
        : null,
    });
    monthCursor.setUTCMonth(monthCursor.getUTCMonth() + 1);
  }
  return result;
}

export function calculateWeeklyTicketCompliance(
  tickets: readonly TicketPeriodRecord[],
  range: TicketAnalysisDateRange,
  priorities: readonly TicketPrioritySlaSetting[],
  categories: readonly TicketCategorySlaSetting[],
  currentSupervisors: readonly CurrentSchoolSupervisors[],
  now: Date = new Date(),
): WeeklyTicketCompliance[] {
  const classified = classifyPeriodTickets(
    tickets,
    range,
    priorities,
    categories,
    currentSupervisors,
    now,
  );
  const cursor = parseDateBoundary(range.fromDate, 'البداية');
  const end = parseDateBoundary(range.toDate, 'النهاية');
  const weekly = new Map<string, { total: number; breached: number }>();
  for (const item of classified) {
    const created = getCreatedAt(item.ticket);
    const elapsed = Math.floor((created.getTime() - cursor.getTime()) / (7 * 86_400_000));
    const weekStart = new Date(cursor.getTime() + Math.max(0, elapsed) * 7 * 86_400_000);
    if (weekStart.getTime() > end.getTime()) continue;
    const key = weekStart.toISOString().slice(0, 10);
    const counts = weekly.get(key) ?? { total: 0, breached: 0 };
    counts.total += 1;
    if (item.breached) counts.breached += 1;
    weekly.set(key, counts);
  }

  const result: WeeklyTicketCompliance[] = [];
  for (let weekStart = new Date(cursor.getTime()); weekStart.getTime() <= end.getTime();) {
    const key = weekStart.toISOString().slice(0, 10);
    const counts = weekly.get(key) ?? { total: 0, breached: 0 };
    result.push({
      week: key,
      total: counts.total,
      breached: counts.breached,
      compliancePercent: counts.total
        ? ((counts.total - counts.breached) / counts.total) * 100
        : null,
    });
    weekStart = new Date(weekStart.getTime() + 7 * 86_400_000);
  }
  return result;
}

export function calculateTicketKpiCompliance(
  tickets: readonly TicketPeriodRecord[],
  kpiStartDate: string,
  periodEndDate: string,
  priorities: readonly TicketPrioritySlaSetting[],
  categories: readonly TicketCategorySlaSetting[],
  currentSupervisors: readonly CurrentSchoolSupervisors[],
  now: Date = new Date(),
): TicketKpiCompliance {
  if (kpiStartDate > periodEndDate) {
    throw new Error('تاريخ بداية احتساب KPI يجب ألا يتجاوز نهاية الفترة.');
  }
  const classified = classifyPeriodTickets(
    tickets,
    { fromDate: kpiStartDate, toDate: periodEndDate },
    priorities,
    categories,
    currentSupervisors,
    now,
  );
  const total = classified.length;
  const breached = classified.filter(({ breached: isBreached }) => isBreached).length;
  return {
    total,
    breached,
    compliancePercent: total ? ((total - breached) / total) * 100 : null,
  };
}

export function analyzeTicketCategoryCompliance(
  tickets: readonly TicketPeriodRecord[],
  range: TicketAnalysisDateRange,
  priorities: readonly TicketPrioritySlaSetting[],
  categories: readonly TicketCategorySlaSetting[],
  currentSupervisors: readonly CurrentSchoolSupervisors[],
  now: Date = new Date(),
): TicketCategoryCompliance[] {
  const classified = classifyPeriodTickets(
    tickets,
    range,
    priorities,
    categories,
    currentSupervisors,
    now,
  );
  const counts = new Map<string, { total: number; breached: number }>();
  for (const item of classified) {
    const category = item.ticket.category_key.trim() || 'غير محدد';
    const values = counts.get(category) ?? { total: 0, breached: 0 };
    values.total += 1;
    if (item.breached) values.breached += 1;
    counts.set(category, values);
  }

  return Array.from(counts.entries())
    .map(([category, values]) => ({
      category,
      total: values.total,
      breached: values.breached,
      compliancePercent: values.total
        ? ((values.total - values.breached) / values.total) * 100
        : null,
    }))
    .sort((a, b) => (
      (a.compliancePercent ?? -1) - (b.compliancePercent ?? -1)
      || b.total - a.total
      || a.category.localeCompare(b.category, 'ar')
    ));
}

export function analyzeTicketHeatmap(
  tickets: readonly TicketPeriodRecord[],
  range: TicketAnalysisDateRange,
  priorities: readonly TicketPrioritySlaSetting[],
  categories: readonly TicketCategorySlaSetting[],
  currentSupervisors: readonly CurrentSchoolSupervisors[],
  now: Date = new Date(),
): TicketHeatmapAnalysis {
  const dayLabels = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];
  const counts = new Map<string, { count: number; breached: number }>();
  const classified = classifyPeriodTickets(
    tickets,
    range,
    priorities,
    categories,
    currentSupervisors,
    now,
  );

  for (const item of classified) {
    const createdAt = getCreatedAt(item.ticket);
    const riyadh = new Date(createdAt.getTime() + 3 * 60 * 60 * 1000);
    const jsDay = riyadh.getUTCDay();
    const dayIndex = (jsDay + 1) % 7;
    const hour = riyadh.getUTCHours();
    const key = `${dayIndex}:${hour}`;
    const values = counts.get(key) ?? { count: 0, breached: 0 };
    values.count += 1;
    if (item.breached) values.breached += 1;
    counts.set(key, values);
  }

  const cells: TicketHeatmapCell[] = [];
  for (let dayIndex = 0; dayIndex < 7; dayIndex += 1) {
    for (let hour = 0; hour < 24; hour += 1) {
      const values = counts.get(`${dayIndex}:${hour}`) ?? { count: 0, breached: 0 };
      cells.push({ dayIndex, hour, count: values.count, breached: values.breached });
    }
  }

  const hourTotals = Array.from({ length: 24 }, (_, hour) =>
    cells.filter((cell) => cell.hour === hour).reduce((sum, cell) => sum + cell.count, 0));
  const peakHourCount = Math.max(...hourTotals);
  const peakHourIndex = hourTotals.findIndex((count) => count === peakHourCount);
  const dayTotals = dayLabels.map((_, dayIndex) =>
    cells.filter((cell) => cell.dayIndex === dayIndex).reduce((sum, cell) => sum + cell.count, 0));
  const peakDayCount = Math.max(...dayTotals);
  const peakDayIndex = dayTotals.findIndex((count) => count === peakDayCount);

  return {
    cells,
    peakHour: peakHourCount > 0 ? { hour: peakHourIndex, count: peakHourCount } : null,
    peakDay: peakDayCount > 0
      ? { dayIndex: peakDayIndex, dayLabel: dayLabels[peakDayIndex], count: peakDayCount }
      : null,
    fridayCount: dayTotals[6],
  };
}

export function analyzeTicketLocationBreakdowns(
  tickets: readonly TicketPeriodRecord[],
  range: TicketAnalysisDateRange,
  priorities: readonly TicketPrioritySlaSetting[],
  categories: readonly TicketCategorySlaSetting[],
  currentSupervisors: readonly CurrentSchoolSupervisors[],
  by: 'school' | 'neighbourhood',
  now: Date = new Date(),
): TicketLocationBreakdown[] {
  const classified = classifyPeriodTickets(
    tickets,
    range,
    priorities,
    categories,
    currentSupervisors,
    now,
  );
  const counts = new Map<string, { total: number; breached: number }>();
  for (const item of classified) {
    const name = by === 'school'
      ? item.ticket.school_name?.trim() || 'غير مسند'
      : item.ticket.school_neighbourhood?.trim() || 'غير محدد';
    const values = counts.get(name) ?? { total: 0, breached: 0 };
    values.total += 1;
    if (item.breached) values.breached += 1;
    counts.set(name, values);
  }

  return Array.from(counts.entries()).map(([name, values]) => ({
    name,
    total: values.total,
    breached: values.breached,
    breachPercent: values.total ? (values.breached / values.total) * 100 : 0,
  }));
}

const UNASSIGNED_NAME = 'غير مسند';

function schoolName(
  ticket: TicketPeriodRecord,
  schools: readonly TicketSchoolInfo[],
): string {
  const name = ticket.school_name?.trim();
  if (name) return name;
  const school = ticket.school_id
    ? schools.find(({ id }) => id === ticket.school_id)
    : undefined;
  return school?.name.trim() || (ticket.school_id ? ticket.school_id : UNASSIGNED_NAME);
}

function getValidPeriodClassified(
  tickets: readonly TicketPeriodRecord[],
  range: TicketAnalysisDateRange,
  priorities: readonly TicketPrioritySlaSetting[],
  categories: readonly TicketCategorySlaSetting[],
  currentSupervisors: readonly CurrentSchoolSupervisors[],
  now: Date,
) {
  return classifyPeriodTickets(
    tickets,
    range,
    priorities,
    categories,
    currentSupervisors,
    now,
  );
}

export function analyzeTicketResponsibilityCompliance(
  tickets: readonly TicketPeriodRecord[],
  range: TicketAnalysisDateRange,
  priorities: readonly TicketPrioritySlaSetting[],
  categories: readonly TicketCategorySlaSetting[],
  currentSupervisors: readonly CurrentSchoolSupervisors[],
  now: Date = new Date(),
): TicketResponsibleCompliance[] {
  const classified = getValidPeriodClassified(
    tickets, range, priorities, categories, currentSupervisors, now,
  );
  const counts = new Map<string, { total: number; open: number; closed: number; breached: number }>();

  for (const item of classified) {
    const responsible = resolveTicketResponsible(item.ticket, categories, currentSupervisors).responsible;
    const countsForResponsible = counts.get(responsible) ?? { total: 0, open: 0, closed: 0, breached: 0 };
    countsForResponsible.total += 1;
    if (item.group === 'open') countsForResponsible.open += 1;
    else countsForResponsible.closed += 1;
    if (item.breached) countsForResponsible.breached += 1;
    counts.set(responsible, countsForResponsible);
  }

  return Array.from(counts.entries())
    .map(([responsible, values]) => ({
      responsible,
      total: values.total,
      open: values.open,
      closed: values.closed,
      breached: values.breached,
      compliancePercent: values.total
        ? ((values.total - values.breached) / values.total) * 100
        : null,
    }))
    .sort((a, b) => a.responsible === UNASSIGNED_NAME
      ? 1
      : b.responsible === UNASSIGNED_NAME
        ? -1
        : a.responsible.localeCompare(b.responsible, 'ar'));
}

export function analyzeTicketResponsibilityGroups(
  tickets: readonly TicketPeriodRecord[],
  range: TicketAnalysisDateRange,
  priorities: readonly TicketPrioritySlaSetting[],
  categories: readonly TicketCategorySlaSetting[],
  currentSupervisors: readonly CurrentSchoolSupervisors[],
  now: Date = new Date(),
): TicketResponsibilityGroupCompliance[] {
  const groups = [
    { id: 'maintenance', label: 'مشرفو الصيانة' },
    { id: 'cleaning', label: 'مشرفو النظافة' },
    { id: 'contractor_safety', label: TICKET_RESPONSIBLE_LABELS.contractor_safety },
    { id: 'contractor_elevators', label: TICKET_RESPONSIBLE_LABELS.contractor_elevators },
    { id: 'unassigned', label: 'غير مسند' },
  ] as const;
  const counts = new Map(groups.map(({ id }) => [id, {
    total: 0,
    breached: 0,
    supervisors: new Set<string>(),
  }]));
  const classified = getValidPeriodClassified(
    tickets, range, priorities, categories, currentSupervisors, now,
  );

  for (const item of classified) {
    const details = resolveTicketResponsible(item.ticket, categories, currentSupervisors);
    const id = details.responsibility === 'none' || details.responsible === UNASSIGNED_NAME
      ? 'unassigned'
      : details.responsibility;
    const group = counts.get(id)!;
    group.total += 1;
    if (item.breached) group.breached += 1;
    if (id === 'maintenance' || id === 'cleaning') group.supervisors.add(details.responsible);
  }

  return groups.map(({ id, label }) => {
    const values = counts.get(id)!;
    return {
      id,
      label,
      total: values.total,
      breached: values.breached,
      compliancePercent: values.total
        ? ((values.total - values.breached) / values.total) * 100
        : null,
      supervisorCount: values.supervisors.size,
    };
  });
}

export function analyzeTopTicketSchools(
  tickets: readonly TicketPeriodRecord[],
  range: TicketAnalysisDateRange,
  priorities: readonly TicketPrioritySlaSetting[],
  categories: readonly TicketCategorySlaSetting[],
  currentSupervisors: readonly CurrentSchoolSupervisors[],
  schools: readonly TicketSchoolInfo[] = [],
  now: Date = new Date(),
): TicketSchoolCount[] {
  const classified = getValidPeriodClassified(
    tickets, range, priorities, categories, currentSupervisors, now,
  );
  const counts = new Map<string, TicketSchoolCount>();

  for (const item of classified) {
    const ticket = item.ticket;
    const key = ticket.school_id ?? UNASSIGNED_NAME;
    const supervisor = resolveTicketResponsible(ticket, categories, currentSupervisors).responsible;
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(key, {
        schoolId: ticket.school_id,
        schoolName: schoolName(ticket, schools),
        supervisor,
        count: 1,
      });
    }
  }

  return Array.from(counts.values()).sort((a, b) =>
    b.count - a.count || a.schoolName.localeCompare(b.schoolName, 'ar'));
}

export function analyzeRepeatedTickets(
  tickets: readonly TicketPeriodRecord[],
  range: TicketAnalysisDateRange,
  priorities: readonly TicketPrioritySlaSetting[],
  categories: readonly TicketCategorySlaSetting[],
  currentSupervisors: readonly CurrentSchoolSupervisors[],
  schools: readonly TicketSchoolInfo[] = [],
  repeatWindowDays: number = REPEAT_TICKET_WINDOW_DAYS,
  now: Date = new Date(),
): RepeatedTicketGroup[] {
  void priorities;
  void categories;
  void currentSupervisors;
  void now;
  if (!Number.isInteger(repeatWindowDays) || repeatWindowDays < 1) {
    throw new Error('عدد أيام تكرار البلاغات يجب أن يكون رقماً صحيحاً موجباً.');
  }

  const periodTickets = getPeriodTickets(tickets, range);
  const groups = new Map<string, Array<{ ticket: TicketPeriodRecord; createdAt: Date }>>();
  for (const item of periodTickets) {
    if (ticketStatusGroup(item.ticket.status_raw) === 'cancelled') continue;
    const key = `${item.ticket.school_id ?? UNASSIGNED_NAME}\u0000${normalizeTicketText(item.ticket.category_key)}`;
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }

  const windowMs = repeatWindowDays * 24 * 60 * 60 * 1000;
  const repeats: RepeatedTicketGroup[] = [];
  for (const group of groups.values()) {
    group.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    for (let start = 0; start < group.length; start += 1) {
      const window = group.filter((item, index) =>
        index >= start
        && item.createdAt.getTime() - group[start].createdAt.getTime() <= windowMs);
      if (window.length < 2) continue;
      const first = window[0].ticket;
      repeats.push({
        schoolId: first.school_id,
        schoolName: schoolName(first, schools),
        category: first.category_key.trim() || 'غير محدد',
        count: window.length,
        ticketIds: window.map(({ ticket }) => ticket.id),
      });
      start += window.length - 1;
    }
  }

  return repeats.sort((a, b) => b.count - a.count
    || a.schoolName.localeCompare(b.schoolName, 'ar'));
}

export function analyzeBreachedTickets(
  tickets: readonly TicketPeriodRecord[],
  range: TicketAnalysisDateRange,
  priorities: readonly TicketPrioritySlaSetting[],
  categories: readonly TicketCategorySlaSetting[],
  currentSupervisors: readonly CurrentSchoolSupervisors[],
  schools: readonly TicketSchoolInfo[] = [],
  now: Date = new Date(),
): TicketBreachedAnalysis {
  const classified = getValidPeriodClassified(
    tickets, range, priorities, categories, currentSupervisors, now,
  ).filter(({ breached }) => breached);

  const bySchoolMap = new Map<string, BreachedTicketBySchool>();
  const byCategoryMap = new Map<string, number>();
  for (const item of classified) {
    const ticket = item.ticket;
    const key = ticket.school_id ?? UNASSIGNED_NAME;
    const school = bySchoolMap.get(key);
    if (school) {
      school.count += 1;
    } else {
      bySchoolMap.set(key, {
        schoolId: ticket.school_id,
        schoolName: schoolName(ticket, schools),
        count: 1,
      });
    }
    const category = ticket.category_key.trim() || 'غير محدد';
    byCategoryMap.set(category, (byCategoryMap.get(category) ?? 0) + 1);
  }

  return {
    bySchool: Array.from(bySchoolMap.values()).sort((a, b) =>
      b.count - a.count
      || (a.schoolName === UNASSIGNED_NAME ? 1 : b.schoolName === UNASSIGNED_NAME ? -1 : 0)
      || a.schoolName.localeCompare(b.schoolName, 'ar')),
    byCategory: Array.from(byCategoryMap.entries())
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category, 'ar')),
  };
}

export function analyzeSupervisorTicketLoad(
  tickets: readonly TicketPeriodRecord[],
  range: TicketAnalysisDateRange,
  priorities: readonly TicketPrioritySlaSetting[],
  categories: readonly TicketCategorySlaSetting[],
  currentSupervisors: readonly CurrentSchoolSupervisors[],
  now: Date = new Date(),
  eligibleSchools: readonly SupervisorEligibleSchoolSource[] = [],
): SupervisorTicketLoad[] {
  const classified = getValidPeriodClassified(
    tickets, range, priorities, categories, currentSupervisors, now,
  );
  const schoolCounts = new Map<string, Set<string>>();
  const ticketCounts = new Map<string, number>();

  for (const assignment of currentSupervisors) {
    if (assignment.maintenance_supervisor_name?.trim()) {
      const name = assignment.maintenance_supervisor_name.trim();
      const schools = schoolCounts.get(name) ?? new Set<string>();
      schools.add(assignment.school_id);
      schoolCounts.set(name, schools);
    }
    if (assignment.cleaning_supervisor_name?.trim()) {
      const name = assignment.cleaning_supervisor_name.trim();
      const schools = schoolCounts.get(name) ?? new Set<string>();
      schools.add(assignment.school_id);
      schoolCounts.set(name, schools);
    }
  }

  for (const item of classified) {
    const responsible = resolveTicketResponsible(item.ticket, categories, currentSupervisors).responsible;
    ticketCounts.set(responsible, (ticketCounts.get(responsible) ?? 0) + 1);
  }

  const names = new Set<string>([
    ...schoolCounts.keys(),
    ...ticketCounts.keys(),
  ]);
  return Array.from(names)
    .map((supervisor) => {
      const schoolCount = eligibleSchools.length
        ? countEligibleSchoolsForSupervisor(eligibleSchools, supervisor)
        : schoolCounts.get(supervisor)?.size ?? 0;
      const ticketCount = ticketCounts.get(supervisor) ?? 0;
      return {
        supervisor,
        schoolCount,
        ticketCount,
        ticketsPerSchool: schoolCount ? ticketCount / schoolCount : null,
      };
    })
    .sort((a, b) => {
      const rank = (name: string) => name.includes('صيانة')
        ? 0
        : name.includes('نظافة')
          ? 1
          : name === TICKET_RESPONSIBLE_LABELS.contractor_safety
            || name === TICKET_RESPONSIBLE_LABELS.contractor_elevators
            ? 2
            : 3;
      return rank(a.supervisor) - rank(b.supervisor)
        || b.ticketCount - a.ticketCount
        || a.supervisor.localeCompare(b.supervisor, 'ar');
    });
}
