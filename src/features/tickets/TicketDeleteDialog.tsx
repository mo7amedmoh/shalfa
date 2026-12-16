import { useState, type FormEvent } from 'react';

const CONFIRM_WORD = 'حذف';

export function TicketDeleteDialog({
  count,
  pending,
  error,
  formatNumber,
  onClose,
  onSubmit,
}: {
  count: number;
  pending: boolean;
  error: string;
  formatNumber: (value: number) => string;
  onClose: () => void;
  onSubmit: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const canSubmit = Boolean(reason.trim()) && confirmText.trim() === CONFIRM_WORD && !pending;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canSubmit) onSubmit(reason.trim());
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="ticket-delete-title"
        className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl"
      >
        <h2 id="ticket-delete-title" className="text-lg font-bold text-rose-800">
          حذف {formatNumber(count)} بلاغ من قاعدة البيانات
        </h2>
        <p className="mt-3 text-sm text-slate-700">
          ستُحذف البلاغات المحددة من كل الصفحات والتحليلات. قبل الحذف يُنزَّل ملف Excel بنسخة احتياطية منها،
          وتُحفظ نسخة كاملة من كل بلاغ في سجل التدقيق. إعادة رفع ملف يحتوي هذه البلاغات تعيدها كبلاغات جديدة.
        </p>
        <form className="mt-4 space-y-3" onSubmit={submit}>
          <label htmlFor="ticket-delete-reason" className="block text-sm font-medium text-slate-700">
            سبب الحذف <span className="text-rose-700">*</span>
          </label>
          <textarea
            id="ticket-delete-reason"
            required
            autoFocus
            rows={3}
            maxLength={2000}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className="w-full rounded-lg border border-slate-300 p-3 text-sm text-slate-900 focus:border-rose-600 focus:outline-none focus:ring-2 focus:ring-rose-200"
          />
          <label htmlFor="ticket-delete-confirm" className="block text-sm font-medium text-slate-700">
            للتأكيد اكتب «{CONFIRM_WORD}»
          </label>
          <input
            id="ticket-delete-confirm"
            value={confirmText}
            onChange={(event) => setConfirmText(event.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={pending}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50"
            >
              رجوع
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="rounded-lg bg-rose-700 px-4 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pending ? 'جارٍ الحذف…' : 'تنزيل النسخة والحذف'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
