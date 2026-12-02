import type { DashboardAccess } from './dashboardAccess';
import type { PermissionKey } from './permissions';
import { dashboardWorkforceJobOptions, type DashboardWorkforceJobId } from './dashboardWorkforceSummary';

export const dashboardCardOptions = [
  { id: 'inventory-shortage', label: 'نواقص المستودع', permissionHint: 'صلاحية عرض المخزون' },
  { id: 'report-follower', label: 'التحديث الجماعي والزيارات المتأخرة', permissionHint: 'صلاحية تسجيل الزيارة والتقرير دون صلاحيات تعديل الخطط' },
  { id: 'plan-summary', label: 'ملخص أداء الخطة', permissionHint: 'صلاحية عرض الخطط' },
  { id: 'ticket-kpi-sla-warning', label: 'تحذير SLA للبلاغات', permissionHint: 'صلاحية عرض الخطط' },
  { id: 'ticket-kpi-sla-breached', label: 'بلاغات تجاوزت مهلة SLA', permissionHint: 'صلاحية عرض الخطط' },
  { id: 'ticket-kpi-critical-open', label: 'بلاغات حرجة مفتوحة', permissionHint: 'صلاحية عرض الخطط' },
  { id: 'ticket-kpi-resolution-hours', label: 'متوسط زمن الحل', permissionHint: 'صلاحية عرض الخطط' },
  { id: 'action-late-visits', label: 'زيارات فاتها موعدها', permissionHint: 'صلاحية إدارة الخطط' },
  { id: 'action-visit-no-report', label: 'زيارات تمت دون تقرير', permissionHint: 'صلاحية إدارة الخطط' },
  { id: 'action-cleaner-shortage', label: 'عجز عمالة النظافة', permissionHint: 'صلاحية إدارة الخطط وإسناد العاملين' },
  { id: 'action-deliverables-due', label: 'مخرجات تستحق خلال 14 يومًا', permissionHint: 'صلاحية تعديل المخرجات' },
  { id: 'action-kpi-pending', label: 'بطاقة الأداء السابقة غير المعتمدة', permissionHint: 'صلاحية تعديل مؤشرات الأداء' },
  { id: 'service-progress', label: 'أداء الخدمات', permissionHint: 'صلاحية عرض الخطط' },
  { id: 'supervisor-performance', label: 'التزام مشرفي الصيانة', permissionHint: 'صلاحية إسناد العاملين' },
  { id: 'workforce-coverage', label: 'تغطية القوى العاملة', permissionHint: 'صلاحية إسناد العاملين' },
  { id: 'workforce-summary', label: 'ملخص القوى العاملة', permissionHint: 'صلاحية عرض القوى العاملة' },
  { id: 'schools-missing-supervisors', label: 'مدارس بلا مشرف صيانة/نظافة', permissionHint: 'صلاحية عرض القوى العاملة' },
  { id: 'rewards-shortcut', label: 'مكافآت الفنيين', permissionHint: 'صلاحية توزيع المكافآت' },
  { id: 'schools-support', label: 'المدارس التي تحتاج دعمًا', permissionHint: 'صلاحية إسناد العاملين' },
  { id: 'contracts-summary', label: 'العقود والمخرجات', permissionHint: 'صلاحية مؤشرات الأداء أو المخرجات' },
  { id: 'recent-activity', label: 'آخر النشاطات', permissionHint: 'صلاحية عرض الإعدادات' },
] as const;

export type DashboardCardId = (typeof dashboardCardOptions)[number]['id'];
export type DashboardCardWidth = 'full' | 'half';
export const dashboardCardLayoutSections = [
  { id: 'section-plan-summary', label: 'ملخص الخطة', cardIds: ['plan-summary'], width: 'full' },
  {
    id: 'section-daily-follow-up',
    label: 'متابعة اليوم',
    cardIds: [
      'action-late-visits',
      'action-visit-no-report',
      'action-cleaner-shortage',
      'action-deliverables-due',
      'action-kpi-pending',
    ],
    width: 'full',
    individualVisibility: true,
  },
  {
    id: 'section-service-progress',
    label: 'أداء الخدمات',
    cardIds: ['service-progress'],
    width: 'full',
    individualVisibility: true,
  },
  {
    id: 'section-report-kpi-summary',
    label: 'ملخص أداء البلاغات',
    cardIds: [
      'ticket-kpi-sla-warning',
      'ticket-kpi-sla-breached',
      'ticket-kpi-critical-open',
      'ticket-kpi-resolution-hours',
    ],
    width: 'full',
    individualVisibility: true,
  },
  { id: 'section-supervisor-performance', label: 'التزام المشرفين', cardIds: ['supervisor-performance'], width: 'half' },
  { id: 'section-workforce-coverage', label: 'تغطية القوى العاملة', cardIds: ['workforce-coverage'], width: 'half' },
  { id: 'section-schools-support', label: 'المدارس التي تحتاج دعمًا', cardIds: ['schools-support'], width: 'half' },
  { id: 'section-contracts-summary', label: 'العقود والمخرجات', cardIds: ['contracts-summary'], width: 'half' },
  { id: 'section-workforce-summary', label: 'ملخص القوى العاملة', cardIds: ['workforce-summary'], width: 'full' },
  { id: 'section-recent-activity', label: 'آخر النشاطات', cardIds: ['recent-activity'], width: 'full' },
] as const satisfies readonly {
  id: string;
  label: string;
  cardIds: readonly DashboardCardId[];
  width: DashboardCardWidth;
  individualVisibility?: boolean;
}[];

export type DashboardCardLayoutSectionId = (typeof dashboardCardLayoutSections)[number]['id'];
export type DashboardCardSettings = {
  hiddenIds: DashboardCardId[];
  hiddenSectionIds: DashboardCardLayoutSectionId[];
  hiddenWorkforceJobs: DashboardWorkforceJobId[];
  order: DashboardCardLayoutSectionId[];
};

export const defaultDashboardCardOrder: DashboardCardLayoutSectionId[] =
  dashboardCardLayoutSections.map(({ id }) => id);
export const defaultDashboardCardSettings: DashboardCardSettings = {
  hiddenIds: [],
  hiddenSectionIds: [],
  hiddenWorkforceJobs: [],
  order: [...defaultDashboardCardOrder],
};

const dashboardCardIdSet = new Set<string>(dashboardCardOptions.map(({ id }) => id));
const dashboardCardSectionIdSet = new Set<string>(dashboardCardLayoutSections.map(({ id }) => id));
const dashboardWorkforceJobIdSet = new Set<string>(dashboardWorkforceJobOptions.map(({ id }) => id));

export function dashboardCardSectionsInOrder(order: readonly DashboardCardLayoutSectionId[]) {
  const positions = new Map(order.map((id, index) => [id, index]));
  return [...dashboardCardLayoutSections]
    .sort((left, right) => (positions.get(left.id) ?? Number.MAX_SAFE_INTEGER)
      - (positions.get(right.id) ?? Number.MAX_SAFE_INTEGER));
}

export function normalizeDashboardCardOrder(value: unknown): DashboardCardLayoutSectionId[] {
  if (value === undefined) return [...defaultDashboardCardOrder];
  if (!Array.isArray(value) || value.length !== defaultDashboardCardOrder.length) {
    return [...defaultDashboardCardOrder];
  }
  const sections = value.filter((id): id is DashboardCardLayoutSectionId =>
    typeof id === 'string' && dashboardCardSectionIdSet.has(id),
  );
  if (sections.length !== defaultDashboardCardOrder.length
    || new Set(sections).size !== defaultDashboardCardOrder.length) {
    return [...defaultDashboardCardOrder];
  }
  return sections;
}

export function groupDashboardCardSections(order: readonly DashboardCardLayoutSectionId[]) {
  const sections = dashboardCardSectionsInOrder(normalizeDashboardCardOrder(order));
  const groups: Array<{ width: DashboardCardWidth; sections: typeof sections }> = [];
  let index = 0;

  while (index < sections.length) {
    const section = sections[index];
    if (!section) break;

    if (section.width === 'half') {
      const next = sections[index + 1];
      if (next?.width === 'half') {
        groups.push({ width: 'half', sections: [section, next] });
        index += 2;
        continue;
      }
    }

    groups.push({ width: section.width, sections: [section] });
    index += 1;
  }

  return groups;
}

export function normalizeDashboardCardSettings(value: unknown): DashboardCardSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('إعدادات بطاقات لوحة التحكم غير صالحة.');
  }
  const hiddenIds = (value as { hiddenIds?: unknown }).hiddenIds;
  const hiddenSectionIds = (value as { hiddenSectionIds?: unknown }).hiddenSectionIds ?? [];
  const hiddenWorkforceJobs = (value as { hiddenWorkforceJobs?: unknown }).hiddenWorkforceJobs ?? [];
  const order = normalizeDashboardCardOrder((value as { order?: unknown }).order);
  if (!Array.isArray(hiddenIds) || hiddenIds.some((id) => typeof id !== 'string')) {
    throw new Error('قائمة البطاقات المخفية في إعدادات لوحة التحكم غير صالحة.');
  }
  if (!Array.isArray(hiddenWorkforceJobs) || hiddenWorkforceJobs.some((id) => typeof id !== 'string')) {
    throw new Error('قائمة الوظائف المخفية في ملخص القوى العاملة غير صالحة.');
  }
  if (!Array.isArray(hiddenSectionIds) || hiddenSectionIds.some((id) => typeof id !== 'string')) {
    throw new Error('قائمة الأقسام المخفية في إعدادات لوحة التحكم غير صالحة.');
  }
  return {
    hiddenIds: [...new Set(hiddenIds.filter((id): id is DashboardCardId => dashboardCardIdSet.has(id)))],
    hiddenSectionIds: [...new Set(
      hiddenSectionIds.filter((id): id is DashboardCardLayoutSectionId => dashboardCardSectionIdSet.has(id)),
    )],
    hiddenWorkforceJobs: [...new Set(
      hiddenWorkforceJobs.filter((id): id is DashboardWorkforceJobId => dashboardWorkforceJobIdSet.has(id)),
    )],
    order,
  };
}

export function isDashboardCardSectionVisible(
  sectionId: DashboardCardLayoutSectionId,
  settings: DashboardCardSettings,
): boolean {
  const section = dashboardCardLayoutSections.find(({ id }) => id === sectionId);
  if (!section) return false;
  if (settings.hiddenSectionIds.includes(sectionId)) return false;
  const individualVisibility = 'individualVisibility' in section && section.individualVisibility === true;
  return individualVisibility
    || !section.cardIds.every((id) => settings.hiddenIds.includes(id));
}

export function setDashboardCardSectionVisibility(
  settings: DashboardCardSettings,
  sectionId: DashboardCardLayoutSectionId,
  visible: boolean,
): DashboardCardSettings {
  const section = dashboardCardLayoutSections.find(({ id }) => id === sectionId);
  if (!section) return settings;

  return {
    ...settings,
    hiddenSectionIds: visible
      ? settings.hiddenSectionIds.filter((id) => id !== sectionId)
      : [...new Set([...settings.hiddenSectionIds, sectionId])],
    hiddenIds: visible && !('individualVisibility' in section && section.individualVisibility === true)
      ? settings.hiddenIds.filter((id) => !section.cardIds.some((sectionCardId) => sectionCardId === id))
      : settings.hiddenIds,
  };
}

export function isDashboardCardVisible(
  id: DashboardCardId,
  settings: DashboardCardSettings,
  access: DashboardAccess,
  permissions: ReadonlySet<PermissionKey>,
): boolean {
  if (settings.hiddenIds.includes(id)) return false;
  const section = dashboardCardLayoutSections.find((candidate) =>
    candidate.cardIds.some((sectionCardId) => sectionCardId === id),
  );
  if (section && settings.hiddenSectionIds.includes(section.id)) return false;

  switch (id) {
    case 'inventory-shortage':
      return permissions.has('inventory.view');
    case 'report-follower':
      return access.reportFollowerView;
    case 'plan-summary':
    case 'service-progress':
      return access.plans && !access.reportFollowerView;
    case 'ticket-kpi-sla-warning':
    case 'ticket-kpi-sla-breached':
    case 'ticket-kpi-critical-open':
    case 'ticket-kpi-resolution-hours':
      return permissions.has('plans.view');
    case 'action-late-visits':
    case 'action-visit-no-report':
      return access.actions;
    case 'action-cleaner-shortage':
      return access.actions && access.staffing;
    case 'action-deliverables-due':
      return access.actions && access.deliverables;
    case 'action-kpi-pending':
      return access.actions && access.kpi;
    case 'supervisor-performance':
    case 'workforce-coverage':
    case 'schools-support':
      return access.workforce && !access.reportFollowerView;
    case 'workforce-summary':
    case 'schools-missing-supervisors':
      return permissions.has('workforce.view');
    case 'rewards-shortcut':
      return access.rewardsShortcut;
    case 'contracts-summary':
      return access.deliverables || access.kpi;
    case 'recent-activity':
      return access.activity;
  }
}
