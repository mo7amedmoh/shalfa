export const schoolContactFields = [
  { key: 'contractor_engineer', label: 'مهندس المقاول' },
  { key: 'maintenance_supervisor', label: 'مشرف الصيانة' },
  { key: 'cleaning_supervisor', label: 'مشرف النظافة' },
  { key: 'gatekeeper', label: 'البواب' },
  { key: 'school_principal', label: 'مدير المدرسة' },
  { key: 'facilities_engineer', label: 'مشرف المرافق' },
] as const;

export const schoolContactsExtraKey = '_school_contacts';

export type SchoolContactKey = (typeof schoolContactFields)[number]['key'];
export type SchoolContacts = Record<SchoolContactKey, string>;

/** The sheet renamed this column; rows synced earlier keep the old header. */
export const facilitiesPersonHeaders = ['اسم مشرف المرافق', 'اسم مهندس المرافق'] as const;

const contactHeaders = new Set(['رقم الاتصال', 'رقم التواصل']);

export function mapSchoolContactColumns(headers: readonly string[], values: readonly string[]): SchoolContacts {
  const indexes = headers.flatMap((header, index) =>
    contactHeaders.has(header.trim().toLocaleLowerCase()) ? [index] : [],
  );
  const facilitiesIndex = headers.findIndex((header) =>
    (facilitiesPersonHeaders as readonly string[]).includes(header.trim()));
  // Only the facilities phone, the last one, may be absent; any other gap would shift the mapping.
  const onlyFacilitiesPhoneMissing = indexes.length === schoolContactFields.length - 1
    && facilitiesIndex > indexes[indexes.length - 1];
  if (indexes.length !== schoolContactFields.length && !onlyFacilitiesPhoneMissing) {
    throw new Error(`متوقع ستة أعمدة لأرقام التواصل، لكن عُثر على ${indexes.length}.`);
  }
  return Object.fromEntries(schoolContactFields.map(({ key }, index) => [
    key,
    values[indexes[index]]?.trim() ?? '',
  ])) as SchoolContacts;
}
