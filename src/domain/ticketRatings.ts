import { normalizeImportName, normalizeMinistryNumber } from './imports';
import { TICKET_RESPONSIBLE_LABELS } from './ticketResponsibility';

export const RATINGS_ZONE = 'Zone 6';
export const UNASSIGNED_SUPERVISOR = TICKET_RESPONSIBLE_LABELS.none;

export type RatingResponsibility = 'maintenance' | 'cleaning' | 'contractor_safety' | 'contractor_elevators';
const responsibilityOrder: readonly RatingResponsibility[] = [
  'maintenance', 'cleaning', 'contractor_safety', 'contractor_elevators',
];

/** Who answers for a ticket, from the wording of «التصنيف (المستوى الثالث)». */
export function ratingResponsibility(category: string): RatingResponsibility {
  const text = normalizeImportName(category);
  if (/نظاف/.test(text)) return 'cleaning';
  if (/انذار|حريق|سلام/.test(text)) return 'contractor_safety';
  if (/مصعد|مصاعد/.test(text)) return 'contractor_elevators';
  return 'maintenance';
}
export const LOW_RATING_MAX = 2;
export const SATISFIED_RATING_MIN = 4;

export const RATING_LABELS: Record<number, string> = {
  5: 'راضي جدا',
  4: 'راضي',
  3: 'محايد',
  2: 'غير راضي',
  1: 'غير راضي جدا',
};

export type RatingTicket = {
  caseId: string;
  createdAt: string;
  status: string;
  zone: string;
  ministryNo: string;
  schoolName: string;
  category: string;
  description: string;
  rating: number | null;
};

export type ParsedRatingFile = {
  tickets: RatingTicket[];
  totalRows: number;
  otherZones: number;
  /** Rows left out because of their status, per status as written in the file. */
  excludedStatuses: Array<{ status: string; count: number }>;
  duplicates: number;
  /** Cells holding something other than a number from 1 to 5; counted as not rated. */
  invalidRatings: number;
};

export type RatingSchoolReference = {
  ministryNo: string | null;
  name: string | null;
  maintenance: RatingSupervisorReference | null;
  cleaning: RatingSupervisorReference | null;
};
export type RatingSupervisorReference = { id: string | null; name: string };

export type RatingSchool = {
  key: string;
  ministryNo: string;
  name: string;
  /** False when the ministry number is not in the schools database. */
  known: boolean;
  tickets: number;
  rated: number;
  unrated: number;
  average: number | null;
  /** Names of those responsible for the tickets still waiting for a rating. */
  pendingWith: string[];
};
/** A school seen through the tickets of one responsible party only. */
export type ResponsibleSchool = RatingSchool & { supervisorKey: string; supervisorName: string };

export type RatingSummary = {
  tickets: number;
  rated: number;
  unrated: number;
  ratedPercent: number;
  average: number | null;
  satisfied: number;
  low: number;
  schools: number;
  /** Schools with at least one rated ticket. */
  schoolsWithRated: number;
  /** Schools with at least one ticket still waiting for a rating. */
  schoolsWithUnrated: number;
  /** Schools that rated none of their tickets. */
  schoolsNeverRated: number;
};

export type SupervisorRatings = RatingSummary & {
  key: string;
  name: string;
  responsibility: RatingResponsibility;
  role: string;
  assigned: boolean;
};
export type CategoryRatings = RatingSummary & { name: string };
export type RatedTicketRow = RatingTicket & { schoolKey: string; supervisorKey: string; supervisorName: string; role: string };

export type RatingAnalysis = {
  summary: RatingSummary;
  supervisors: SupervisorRatings[];
  schools: RatingSchool[];
  /** One entry per school and responsible party; a school repeats when several parties serve it. */
  responsibleSchools: ResponsibleSchool[];
  categories: CategoryRatings[];
  distribution: Array<{ rating: number; label: string; count: number }>;
  tickets: RatedTicketRow[];
  firstDate: string | null;
  lastDate: string | null;
};

const headerAliases = {
  caseId: ['رقم البلاغ', 'معرف الحالة'],
  createdAt: ['تاريخ الإنشاء'],
  status: ['الحالة'],
  zone: ['Zone / المحافظة', 'Zone'],
  ministryNo: ['الرقم الوزاري'],
  schoolName: ['المدرسة', 'اسم المدرسة'],
  category: ['التصنيف (المستوى الثالث)', 'التصنيف'],
  description: ['الوصف'],
  rating: ['التقييم'],
} as const;
type Field = keyof typeof headerAliases;
const requiredFields: readonly Field[] = ['caseId', 'status', 'zone', 'ministryNo', 'schoolName', 'rating'];

// The export writes the assigned status as «مسند»; the platform shows it as «تم التعيين».
// Cancelled tickets are left out of every ticket calculation in the project.
const excludedStatusKeys = new Set(
  ['تم التعيين', 'مسند', 'قيد التنفيذ', 'ملغى', 'ملغي'].map((status) => normalizeImportName(status)),
);

const headerKey = (value: string) => normalizeImportName(value).replace(/\s*\/\s*/g, '/');
const zoneKey = (value: string) => value.toLowerCase().replace(/[\s_-]+/g, '');

function cellText(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim();
}

function parseRating(text: string): number | null {
  const number = Number(text.replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660)));
  return Number.isInteger(number) && number >= 1 && number <= 5 ? number : null;
}

export function parseRatingRows(rows: readonly Record<string, unknown>[]): ParsedRatingFile {
  if (!rows.length) throw new Error('الملف لا يحتوي على بلاغات.');
  const headers = new Map(Object.keys(rows[0]).map((header) => [headerKey(header), header]));
  const columns = Object.fromEntries(Object.entries(headerAliases).map(([field, aliases]) => [
    field,
    aliases.map((alias) => headers.get(headerKey(alias))).find((header) => header !== undefined),
  ])) as Record<Field, string | undefined>;
  const missing = requiredFields.filter((field) => columns[field] === undefined);
  if (missing.length) {
    throw new Error(`أعمدة ناقصة في الملف: ${missing.map((field) => headerAliases[field][0]).join('، ')}.`);
  }

  const read = (row: Record<string, unknown>, field: Field) => {
    const column = columns[field];
    return column === undefined ? '' : cellText(row[column]);
  };
  const tickets: RatingTicket[] = [];
  const excluded = new Map<string, number>();
  const seen = new Set<string>();
  let otherZones = 0;
  let duplicates = 0;
  let invalidRatings = 0;

  for (const row of rows) {
    if (zoneKey(read(row, 'zone')) !== zoneKey(RATINGS_ZONE)) {
      otherZones += 1;
      continue;
    }
    const caseId = read(row, 'caseId');
    if (caseId && seen.has(caseId)) {
      duplicates += 1;
      continue;
    }
    if (caseId) seen.add(caseId);
    const status = read(row, 'status');
    if (excludedStatusKeys.has(normalizeImportName(status))) {
      excluded.set(status, (excluded.get(status) ?? 0) + 1);
      continue;
    }
    const ratingText = read(row, 'rating');
    const rating = ratingText ? parseRating(ratingText) : null;
    if (ratingText && rating === null) invalidRatings += 1;
    tickets.push({
      caseId,
      createdAt: read(row, 'createdAt'),
      status,
      zone: read(row, 'zone'),
      ministryNo: read(row, 'ministryNo'),
      schoolName: read(row, 'schoolName'),
      category: read(row, 'category') || 'غير محدد',
      description: read(row, 'description'),
      rating,
    });
  }

  return {
    tickets,
    totalRows: rows.length,
    otherZones,
    excludedStatuses: [...excluded].map(([status, count]) => ({ status, count })),
    duplicates,
    invalidRatings,
  };
}

function groupBy<Item>(items: readonly Item[], key: (item: Item) => string): Map<string, Item[]> {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

function averageRating(tickets: readonly RatingTicket[]): number | null {
  const ratings = tickets.flatMap(({ rating }) => (rating === null ? [] : [rating]));
  return ratings.length ? ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length : null;
}

function summarize(tickets: readonly RatedTicketRow[]): RatingSummary {
  const schools = [...groupBy(tickets, ({ schoolKey }) => schoolKey).values()];
  const rated = tickets.filter(({ rating }) => rating !== null).length;
  return {
    tickets: tickets.length,
    rated,
    unrated: tickets.length - rated,
    ratedPercent: tickets.length ? (rated / tickets.length) * 100 : 0,
    average: averageRating(tickets),
    satisfied: tickets.filter(({ rating }) => rating !== null && rating >= SATISFIED_RATING_MIN).length,
    low: tickets.filter(({ rating }) => rating !== null && rating <= LOW_RATING_MAX).length,
    schools: schools.length,
    schoolsWithRated: schools.filter((group) => group.some(({ rating }) => rating !== null)).length,
    schoolsWithUnrated: schools.filter((group) => group.some(({ rating }) => rating === null)).length,
    schoolsNeverRated: schools.filter((group) => group.every(({ rating }) => rating === null)).length,
  };
}

/** Schools are matched by ministry number alone; a leading M or zeros never matter. */
export function analyzeTicketRatings(
  tickets: readonly RatingTicket[],
  references: readonly RatingSchoolReference[],
): RatingAnalysis {
  const referenceByNumber = new Map<string, RatingSchoolReference>();
  const parties = new Map<string, Pick<SupervisorRatings, 'name' | 'responsibility' | 'assigned'>>();
  const partyKey = (responsibility: RatingResponsibility, supervisor?: RatingSupervisorReference | null) => (
    supervisor ? `${responsibility}:${supervisor.id ?? supervisor.name}` : responsibility
  );
  for (const reference of references) {
    const number = normalizeMinistryNumber(reference.ministryNo);
    if (number && !referenceByNumber.has(number)) referenceByNumber.set(number, reference);
    for (const responsibility of ['maintenance', 'cleaning'] as const) {
      const supervisor = reference[responsibility];
      if (supervisor) parties.set(partyKey(responsibility, supervisor), { name: supervisor.name, responsibility, assigned: true });
    }
  }
  parties.set('contractor_safety', {
    name: TICKET_RESPONSIBLE_LABELS.contractor_safety, responsibility: 'contractor_safety', assigned: true,
  });

  const rows = tickets.map((ticket): RatedTicketRow => {
    const number = normalizeMinistryNumber(ticket.ministryNo);
    const responsibility = ratingResponsibility(ticket.category);
    const isContractor = responsibility === 'contractor_safety' || responsibility === 'contractor_elevators';
    const supervisor = isContractor ? null : referenceByNumber.get(number)?.[responsibility];
    const key = partyKey(responsibility, supervisor);
    const name = isContractor ? TICKET_RESPONSIBLE_LABELS[responsibility] : supervisor?.name ?? UNASSIGNED_SUPERVISOR;
    if (!parties.has(key)) parties.set(key, { name, responsibility, assigned: isContractor });
    return {
      ...ticket,
      schoolKey: number || `name:${normalizeImportName(ticket.schoolName)}`,
      supervisorKey: key,
      supervisorName: name,
      role: TICKET_RESPONSIBLE_LABELS[responsibility],
    };
  });

  const describeSchool = (key: string, group: readonly RatedTicketRow[]): RatingSchool => {
    const reference = referenceByNumber.get(key);
    const pending = group.filter(({ rating }) => rating === null);
    return {
      key,
      ministryNo: reference?.ministryNo ?? group[0].ministryNo,
      name: reference?.name?.trim() || group[0].schoolName,
      known: reference !== undefined,
      tickets: group.length,
      rated: group.length - pending.length,
      unrated: pending.length,
      average: averageRating(group),
      pendingWith: [...new Set(pending.map(({ supervisorName }) => supervisorName))],
    };
  };
  const mostPendingFirst = (left: RatingSchool, right: RatingSchool) => (
    right.unrated - left.unrated || left.name.localeCompare(right.name, 'ar')
  );
  const schools = [...groupBy(rows, ({ schoolKey }) => schoolKey)]
    .map(([key, group]) => describeSchool(key, group))
    .sort(mostPendingFirst);

  const bySupervisor = groupBy(rows, ({ supervisorKey }) => supervisorKey);
  const responsibleSchools = [...bySupervisor.values()]
    .flatMap((partyRows) => [...groupBy(partyRows, ({ schoolKey }) => schoolKey)].map(([key, group]): ResponsibleSchool => ({
      ...describeSchool(key, group),
      supervisorKey: group[0].supervisorKey,
      supervisorName: group[0].supervisorName,
    })))
    .sort(mostPendingFirst);
  const supervisors = [...parties]
    .map(([key, party]): SupervisorRatings => ({
      key, ...party, role: TICKET_RESPONSIBLE_LABELS[party.responsibility], ...summarize(bySupervisor.get(key) ?? []),
    }))
    .sort((left, right) => (
      responsibilityOrder.indexOf(left.responsibility) - responsibilityOrder.indexOf(right.responsibility)
      || right.tickets - left.tickets
      || left.name.localeCompare(right.name, 'ar')
    ));

  const days = rows.map(({ createdAt }) => createdAt.slice(0, 10)).filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day)).sort();
  return {
    summary: summarize(rows),
    supervisors,
    schools,
    responsibleSchools,
    categories: [...groupBy(rows, ({ category }) => category)]
      .map(([name, group]): CategoryRatings => ({ name, ...summarize(group) }))
      .sort((left, right) => right.tickets - left.tickets),
    distribution: [5, 4, 3, 2, 1].map((rating) => ({
      rating,
      label: RATING_LABELS[rating],
      count: rows.filter((row) => row.rating === rating).length,
    })),
    tickets: rows,
    firstDate: days[0] ?? null,
    lastDate: days.at(-1) ?? null,
  };
}

export type RatingOutreach = { schools: RatingSchool[]; tickets: number; percentAfter: number };

/** The few schools whose pending ratings would raise the rated share the most. */
export function ratingOutreach(analysis: RatingAnalysis, limit = 5): RatingOutreach {
  const schools = analysis.schools.filter(({ unrated }) => unrated > 0).slice(0, limit);
  const tickets = schools.reduce((sum, { unrated }) => sum + unrated, 0);
  const { rated, tickets: total } = analysis.summary;
  return { schools, tickets, percentAfter: total ? ((rated + tickets) / total) * 100 : 0 };
}

/** The school that supplied the most ratings, when it alone gave a quarter of them or more. */
export function dominantRatingSchool(analysis: RatingAnalysis): { school: RatingSchool; percent: number } | null {
  const [school] = [...analysis.schools].sort((left, right) => right.rated - left.rated);
  if (!school?.rated || analysis.summary.schoolsWithRated < 2) return null;
  const percent = (school.rated / analysis.summary.rated) * 100;
  return percent >= 25 ? { school, percent } : null;
}
