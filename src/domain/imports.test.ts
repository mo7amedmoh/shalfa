import { describe, expect, it } from 'vitest';
import {
  autoDetectImportColumns,
  isSchoolSupervisorSourceHeader,
  placeSchoolSupervisorColumns,
  matchImportEmployees,
  normalizeImportName,
  normalizeMinistryNumber,
  normalizePhone,
  parseImportDate,
  parseImportInteger,
  parseMonthlyPlanRows,
  resolvePlanPerson,
  resolveSchoolPlanPerson,
  schoolPersonDefault,
  schoolSupervisorSheetName,
} from './imports';

describe('import value normalization', () => {
  it('normalizes Arabic-Indic ministry numbers', () => {
    expect(normalizeMinistryNumber(' ٩٥١ ٨٣ ')).toBe('95183');
    expect(normalizeMinistryNumber('M010801')).toBe('10801');
    expect(normalizeMinistryNumber('10801')).toBe('10801');
    expect(normalizeMinistryNumber('010801')).toBe('10801');
    expect(normalizeMinistryNumber('m10801')).toBe('10801');
    expect(normalizeMinistryNumber('00010801')).toBe('10801');
    expect(normalizeMinistryNumber('')).toBe('');
  });

  it('matches name variants without treating distinct full names as identical', () => {
    expect(normalizeImportName(' مُشْرِف تجريبي ')).toBe(normalizeImportName('مشرف تجريبي'));
    expect(normalizeImportName('أ ب')).toBe(normalizeImportName('ا ب'));
    expect(normalizeImportName('موظف')).not.toBe(normalizeImportName('موظف تجريبي'));
  });

  it('resolves a remembered alias before exact-name matching', () => {
    const employees = [
      { id: 'one', full_name: 'مشرف تجريبي' },
      { id: 'two', full_name: 'مهندس افتراضي' },
    ];
    expect(matchImportEmployees('بديل تجريبي', employees, [
      { alias_normalised: normalizeImportName('بديل تجريبي'), employee_id: 'one' },
    ])).toEqual([employees[0]]);
    expect(matchImportEmployees('مشرف تجريبي ', employees, [])).toEqual([employees[0]]);
  });

  it('resolves names in order and falls back to free text', () => {
    const employees = [{ id: 'one', full_name: 'هاني عراقي' }];
    const aliases = [{ alias_normalised: normalizeImportName('هاني'), employee_id: 'one' }];
    expect(resolvePlanPerson('هاني', employees, aliases).source).toBe('alias');
    expect(resolvePlanPerson('اسم غير مسجل', employees, aliases)).toMatchObject({ employee: null, name: 'اسم غير مسجل', source: 'free_text' });
    expect(resolvePlanPerson('', employees, [], 'هاني عراقي').source).toBe('employee');
    expect(resolvePlanPerson('', [], [], 'اسم من قاعدة المباني').source).toBe('school');
  });

  it('keeps the supervisor columns in their sheet position', () => {
    const columns = ['اسم مهندس المقاول', 'اسم المشرف (صيانة)', 'رقم الاتصال', 'اسم المشرف (نظافة)', 'البواب', 'اسم مشرف المرافق']
      .map((header, index) => ({ header, index }));
    expect(placeSchoolSupervisorColumns(columns, () => true).map(({ index, supervisorService }) => [index, supervisorService]))
      .toEqual([[0, null], [1, 'maintenance'], [2, null], [3, 'cleaning'], [4, null], [5, null]]);
    expect(placeSchoolSupervisorColumns(columns, (index) => index !== 1).map(({ index }) => index)).toEqual([0, 2, 3, 4, 5]);
    expect(placeSchoolSupervisorColumns(columns.slice(4), () => true).map(({ supervisorService }) => supervisorService))
      .toEqual([null, null, 'maintenance', 'cleaning']);
  });

  it('uses only name columns from the school source fields', () => {
    const school = { source_fields: { 'اسم مهندس المرافق': 'مهندس المدرسة', 'رقم الاتصال': '0500000000', 'اسم المشرف (صيانة)': 'مشرف المدرسة' } };
    expect(schoolPersonDefault(school, 'engineer', 'maintenance')).toBe('مهندس المدرسة');
    expect(schoolPersonDefault({
      source_fields: { 'اسم مشرف المرافق': 'مشرف المرافق', 'اسم مهندس المقاول': 'مهندس المقاول' },
    }, 'engineer', 'maintenance')).toBe('مشرف المرافق');
    expect(schoolPersonDefault(school, 'supervisor', 'maintenance')).toBe('مشرف المدرسة');
    expect(schoolPersonDefault(school, 'supervisor', 'maintenance', {
      maintenance_supervisor_id: 'assigned-id',
      maintenance_supervisor_name: 'مشرف مسند',
    })).toBe('مشرف مسند');
    expect(schoolPersonDefault(school, 'supervisor', 'maintenance', {
      maintenance_supervisor_id: 'assigned-id',
      maintenance_supervisor_name: 'مشرف مسند',
    }, false)).toBe('مشرف مسند');
    expect(schoolPersonDefault(school, 'supervisor', 'maintenance', null, false)).toBe('');
  });

  it('resolves building supervisor headers independently by service', () => {
    const sourceFields = {
      'مشرف الصيانة': 'مشرف صيانة المبنى',
      'مشرف النظافة': 'مشرف نظافة المبنى',
    };
    expect(schoolSupervisorSheetName(sourceFields, 'maintenance')).toBe('مشرف صيانة المبنى');
    expect(schoolSupervisorSheetName(sourceFields, 'cleaning')).toBe('مشرف نظافة المبنى');
    expect(isSchoolSupervisorSourceHeader('اسم المشرف صيانة')).toBe(true);
    expect(isSchoolSupervisorSourceHeader('مشرف النظافة')).toBe(true);
    expect(schoolSupervisorSheetName({
      'اسم مشرف الصيانة العام': 'مشرف الصيانة البديل',
      'اسم مشرف النظافة العام': 'مشرف النظافة البديل',
    }, 'maintenance')).toBe('مشرف الصيانة البديل');
    expect(schoolSupervisorSheetName({
      'اسم مشرف الصيانة العام': 'مشرف الصيانة البديل',
      'اسم مشرف النظافة العام': 'مشرف النظافة البديل',
    }, 'cleaning')).toBe('مشرف النظافة البديل');
  });

  it('resolves an assigned school supervisor by employee ID before aliases', () => {
    const employees = [
      { id: 'assigned', full_name: 'مشرف الإسناد' },
      { id: 'alias-target', full_name: 'موظف آخر' },
    ];
    expect(resolveSchoolPlanPerson('', employees, [{
      alias_normalised: normalizeImportName('مشرف الإسناد'),
      employee_id: 'alias-target',
    }], {
      source_fields: { 'اسم المشرف (صيانة)': 'مشرف الإسناد' },
    }, 'maintenance', {
      maintenance_supervisor_id: 'assigned',
      maintenance_supervisor_name: 'مشرف الإسناد',
      cleaning_supervisor_id: null,
      cleaning_supervisor_name: null,
    })).toMatchObject({
      employee: employees[0],
      name: 'مشرف الإسناد',
      source: 'assignment',
    });
  });

  it.each([
    ['05 1234 5678', '+966512345678', true],
    ['+966 5 1234 5678', '+966512345678', true],
    ['٥١٢٣٤٥٦٧٨', '+966512345678', true],
    ['12345', null, false],
  ] as const)('normalizes phone %s', (input, phone, valid) => {
    expect(normalizePhone(input)).toEqual({ phone, valid });
  });

  it('parses non-negative integer cells with Arabic-Indic digits', () => {
    expect(parseImportInteger('١٢')).toBe(12);
    expect(parseImportInteger('0')).toBe(0);
    expect(parseImportInteger('-1')).toBeNull();
    expect(parseImportInteger('١٫٥')).toBeNull();
  });
});

describe('import date parsing', () => {
  it('parses Excel serial dates and common text formats', () => {
    expect(parseImportDate(46300)).toBe('2026-10-05');
    expect(parseImportDate(46327)).toBe('2026-11-01');
    expect(parseImportDate('٥/١١/٢٠٢٦')).toBe('2026-11-05');
    expect(parseImportDate('1-Nov-26')).toBe('2026-11-01');
    expect(parseImportDate('2026-11-05')).toBe('2026-11-05');
    expect(parseImportDate('31/02/2026')).toBeNull();
    expect(parseImportDate('')).toBeNull();
  });
});

describe('monthly plan workbook parser', () => {
  it('parses an anonymized monthly source sample and detects Arabic headers', () => {
    const headers = [
      'الرقم الوزاري',
      'تصنيف الوحدة',
      'مهندس المرافق مقاول الباطن',
      'تاريخ الصيانة',
      'مشرف الصيانة',
      'تاريخ التكييف',
      'مشرف التكييف',
      'تاريخ النظافة',
      'مشرف النظافة',
      'تاريخ الأمن و السلامة',
      'شركة الأمن و السلامة',
      'تاريخ المصاعد',
      'شركة المصاعد',
      'تاريخ توريد المياه',
      'ملاحظات توريد مياة',
      'تاريخ النزح',
      'ملاحظات النزح',
    ];
    const rows = parseMonthlyPlanRows(headers, [[
      '000123', 'مستقل', 'مهندس مجهول', 46327, 'مشرف تجريبي', 46327, 'مشرف تجريبي',
      '', '', '', 'شركة تجريبية', '', 'لا ينطبق', 46327, 'ملاحظة', '', '',
    ]], 'تاريخ الصيانة', 'مشرف الصيانة');

    expect(rows[0]).toMatchObject({
      ministryNumber: '000123',
      buildingType: 'مستقل',
      engineerName: 'مهندس مجهول',
      plannedDate: '2026-11-01',
      supervisorName: 'مشرف تجريبي',
      acDate: '2026-11-01',
      acSupervisor: 'مشرف تجريبي',
    });
    expect(autoDetectImportColumns(headers, {
      ministry: ['الرقم الوزاري'],
      class: ['تصنيف الوحدة'],
      date: ['تاريخ الصيانة'],
    })).toEqual({ ministry: 0, class: 1, date: 3 });
  });
});
