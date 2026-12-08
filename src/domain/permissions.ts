export const permissionGroups = {
  dashboard: 'لوحة التحكم',
  schools: 'المدارس',
  plans: 'الخطط',
  workforce: 'القوى العاملة',
  placement: 'التسكين',
  gatekeepers: 'بوابات الأمن',
  residence: 'بيانات الإقامة',
  staffing: 'قواعد العمالة',
  attendance: 'التحضير',
  kpi: 'مؤشرات الأداء',
  deliverables: 'المخرجات التعاقدية',
  rewards: 'المكافآت',
  reports: 'التقارير',
  tools: 'الأدوات',
  tickets: 'متابعة البلاغات',
  settings: 'الإعدادات',
  users: 'المستخدمون',
  audit: 'التدقيق',
  inventory: 'المخزون',
} as const;

export const permissions = {
  'dashboard.view': { group: 'dashboard', label: 'عرض لوحة التحكم' },
  'schools.view': { group: 'schools', label: 'عرض المدارس' },
  'schools.edit': { group: 'schools', label: 'تعديل المدارس' },
  'schools.sync': { group: 'schools', label: 'مزامنة المدارس' },
  'schools.cleanup': { group: 'schools', label: 'تنظيف المدارس' },
  'schools.correct_size': { group: 'schools', label: 'تصحيح أحجام المدارس' },
  'schools.export_csv': { group: 'schools', label: 'تصدير المدارس' },
  'plans.view': { group: 'plans', label: 'عرض الخطط' },
  'plans.create_delete': { group: 'plans', label: 'إنشاء وحذف الخطط' },
  'plans.edit_rows': { group: 'plans', label: 'تعديل صفوف الخطط' },
  'plans.write_row_fields': { group: 'plans', label: 'كتابة حقول صفوف الخطط' },
  'plans.undo_row_edits': { group: 'plans', label: 'التراجع عن تعديلات الصفوف' },
  'plans.record_visit_report': { group: 'plans', label: 'تسجيل الزيارة والتقرير' },
  'plans.bulk_update_general': { group: 'plans', label: 'التحديث الجماعي للخطط العامة' },
  'plans.import': { group: 'plans', label: 'استيراد الخطط' },
  'plans.redistribute_remaining': { group: 'plans', label: 'إعادة توزيع المتبقي' },
  'plans.manage_types': { group: 'plans', label: 'إدارة أنواع الخطط' },
  'workforce.view': { group: 'workforce', label: 'عرض القوى العاملة' },
  'workforce.import_employees': { group: 'workforce', label: 'استيراد الموظفين' },
  'workforce.assign_cleaners': { group: 'workforce', label: 'إسناد العاملين' },
  'workforce.assign_schools': { group: 'workforce', label: 'إسناد المدارس للمشرفين' },
  'workforce.view_contacts': { group: 'workforce', label: 'عرض بيانات التواصل' },
  'workforce.view_id_image': { group: 'workforce', label: 'عرض صور الهوية' },
  'placement.cleaners.view': { group: 'placement', label: 'عرض إسناد المنظفين' },
  'placement.gatekeepers.view': { group: 'placement', label: 'عرض إسناد بوابات الأمن' },
  'gatekeepers.manage': { group: 'gatekeepers', label: 'إدارة بوابات الأمن' },
  'gatekeepers.backfill': { group: 'gatekeepers', label: 'معالجة حركة البوابات' },
  'gatekeepers.export_residence': { group: 'gatekeepers', label: 'تصدير بيانات السكن' },
  'residence.reveal': { group: 'residence', label: 'كشف أرقام السكن' },
  'staffing.rules.view': { group: 'staffing', label: 'عرض قواعد التعاقد' },
  'staffing.rules.edit': { group: 'staffing', label: 'تعديل قواعد التعاقد' },
  'staffing.exceptions.manage': { group: 'staffing', label: 'إدارة استثناءات التعاقد' },
  'attendance.view': { group: 'attendance', label: 'عرض التحضير' },
  'attendance.manage': { group: 'attendance', label: 'إدارة التحضير' },
  'attendance.import': { group: 'attendance', label: 'استيراد التحضير' },
  'attendance.export': { group: 'attendance', label: 'تصدير التحضير' },
  'kpi.view': { group: 'kpi', label: 'عرض مؤشرات الأداء' },
  'kpi.edit': { group: 'kpi', label: 'تعديل مؤشرات الأداء' },
  'kpi.approve': { group: 'kpi', label: 'اعتماد مؤشرات الأداء' },
  'deliverables.view': { group: 'deliverables', label: 'عرض المخرجات' },
  'deliverables.edit': { group: 'deliverables', label: 'تعديل المخرجات' },
  'rewards.view': { group: 'rewards', label: 'عرض المكافآت' },
  'rewards.distribute': { group: 'rewards', label: 'توزيع المكافآت' },
  'reports.tools': { group: 'reports', label: 'عرض أدوات التقارير' },
  'tools.ticket_analysis': { group: 'tools', label: 'تحليل التذاكر' },
  'tickets.view': { group: 'tickets', label: 'عرض البلاغات' },
  'tickets.import': { group: 'tickets', label: 'استيراد البلاغات' },
  'tickets.settings': { group: 'tickets', label: 'إعدادات البلاغات' },
  'settings.view': { group: 'settings', label: 'عرض الإعدادات' },
  'users.manage': { group: 'users', label: 'إدارة المستخدمين' },
  'users.create': { group: 'users', label: 'إنشاء المستخدمين' },
  'users.assign_roles': { group: 'users', label: 'إسناد الأدوار' },
  'audit.view': { group: 'audit', label: 'عرض سجل التدقيق' },
  'inventory.view': { group: 'inventory', label: 'عرض المخزون' },
  'inventory.manage_items': { group: 'inventory', label: 'إدارة أصناف المخزون' },
  'inventory.receive_stock': { group: 'inventory', label: 'استلام المخزون' },
  'inventory.adjust': { group: 'inventory', label: 'جرد وتسوية المخزون' },
  'inventory.request': { group: 'inventory', label: 'طلب مخزون' },
  'inventory.approve': { group: 'inventory', label: 'اعتماد طلبات المخزون' },
  'inventory.issue': { group: 'inventory', label: 'صرف المخزون' },
  'inventory.export_order': { group: 'inventory', label: 'تصدير أمر الصرف' },
} as const;

export type PermissionKey = keyof typeof permissions;

export const permissionKeys = Object.keys(permissions) as PermissionKey[];

export function isPermissionKey(value: string): value is PermissionKey {
  return Object.hasOwn(permissions, value);
}

export function parsePermissionKeys(value: unknown): PermissionKey[] {
  if (!Array.isArray(value)) {
    const received = value === null ? 'null' : typeof value;
    throw new Error(`استجابة الصلاحيات غير صالحة: المتوقع مصفوفة نصوص، والمستلم ${received}.`);
  }

  const nonStringIndex = value.findIndex((key) => typeof key !== 'string');
  if (nonStringIndex !== -1) {
    throw new Error(`استجابة الصلاحيات غير صالحة: العنصر عند الفهرس ${nonStringIndex} ليس نصًا.`);
  }

  return value.filter((key): key is PermissionKey => {
    if (isPermissionKey(key)) return true;
    console.warn(`تم تجاهل مفتاح صلاحية غير موجود في الكتالوج المحلي: ${key}`);
    return false;
  });
}
