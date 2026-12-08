import { loadXlsx } from '../../lib/xlsx';

const ticketFileExtension = /\.(csv|xls|xlsx)$/i;

export async function readTicketSpreadsheetRows(file: File): Promise<Record<string, unknown>[]> {
  if (!ticketFileExtension.test(file.name)) {
    throw new Error('اختر ملف Excel بامتداد .xlsx أو .xls أو ملف CSV.');
  }
  const XLSX = await loadXlsx();
  const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) throw new Error('ملف Excel لا يحتوي على ورقة عمل.');
  const worksheet = workbook.Sheets[firstSheetName];
  if (!worksheet) throw new Error('تعذر قراءة ورقة العمل الأولى في الملف.');
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, {
    defval: '',
    raw: false,
    blankrows: false,
  });
}
