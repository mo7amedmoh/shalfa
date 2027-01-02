import type { SchoolRecord } from './schoolTypes';
import { SCHOOL_SIZE_LABELS } from '../../domain/staffing';
import { schoolSupervisorSheetName } from '../../domain/imports';
import { mergeCoordinateColumns, SCHOOL_LOCATION_HEADER } from '../../domain/schoolMap';
import { SchoolLocationLink } from './SchoolLocationLink';
import { SchoolSupervisorDisplay } from './SchoolSupervisorDisplay';

function display(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '—';
}

function supervisorSheetName(school: SchoolRecord, planType: 'maintenance' | 'cleaning'): string {
  if (school.useSheetSupervisorFallback === false) return '';
  return schoolSupervisorSheetName(
    Object.fromEntries(school.source_columns.map(({ header, value }) => [header, value])),
    planType,
  );
}

export function SchoolDetails({ school }: { school: SchoolRecord }) {
  return (
    <div className="grid gap-3 text-xs text-slate-700">
      <dl className="grid gap-1">
        {mergeCoordinateColumns(school.source_columns).map(({ header, value }, index) => (
          <div key={`${index}:${header}`}>
            <dt className="inline font-bold">{header}: </dt>
            <dd className="inline">{header === SCHOOL_LOCATION_HEADER ? <SchoolLocationLink school={school} /> : display(value)}</dd>
          </div>
        ))}
      </dl>
      <dl className="grid gap-2 border-t border-slate-200 pt-2">
        <div><dt className="font-bold">مشرف الصيانة: </dt><dd><SchoolSupervisorDisplay
          employeeId={school.currentSupervisors?.maintenance_supervisor_id ?? null}
          employeeName={school.currentSupervisors?.maintenance_supervisor_name ?? null}
          sheetName={supervisorSheetName(school, 'maintenance')}
          excludedSupervisorIds={school.excludedSupervisorIds}
          excludedSupervisorNames={school.excludedSupervisorNames}
        /></dd></div>
        <div><dt className="font-bold">مشرف النظافة: </dt><dd><SchoolSupervisorDisplay
          employeeId={school.currentSupervisors?.cleaning_supervisor_id ?? null}
          employeeName={school.currentSupervisors?.cleaning_supervisor_name ?? null}
          sheetName={supervisorSheetName(school, 'cleaning')}
          excludedSupervisorIds={school.excludedSupervisorIds}
          excludedSupervisorNames={school.excludedSupervisorNames}
        /></dd></div>
      </dl>
      <dl className="grid gap-1 border-t border-slate-200 pt-2">
        <div><dt className="inline font-bold">ضمن نطاق الخطط: </dt><dd className="inline">{school.plan_scope ? 'نعم' : 'لا'}</dd></div>
        <div><dt className="inline font-bold">الحجم حسب المدرسة: </dt><dd className="inline">{school.size_source ? SCHOOL_SIZE_LABELS[school.size_source] : 'غير محدد'}</dd></div>
        <div><dt className="inline font-bold">الحجم المرجعي من الفصول: </dt><dd className="inline">{school.size_calc ? SCHOOL_SIZE_LABELS[school.size_calc] : 'غير محدد'}</dd></div>
        <div><dt className="inline font-bold">عدد الفصول: </dt><dd className="inline">{display(school.class_count)}</dd></div>
        <div><dt className="inline font-bold">مقاول مصاعد: </dt><dd className="inline">{school.has_elevator_contractor ? 'موجود' : 'غير موجود'}</dd></div>
        {school.missing_from_sheet_at && <div className="font-bold text-amber-800">هذا السجل غير موجود في آخر نسخة من الورقة.</div>}
      </dl>
    </div>
  );
}
