import { useState, type FormEvent } from 'react';
import type { TicketManualResolutionAction } from './ticketManualResolution';

export function TicketManualResolutionDialog({
  caseId,
  caseCount = 1,
  action,
  pending,
  error,
  onClose,
  onSubmit,
}: {
  caseId: string;
  caseCount?: number;
  action: TicketManualResolutionAction;
  pending: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const isSetting = action === 'set';
  const isBulk = caseCount > 1;
  const title = isSetting
    ? isBulk ? 'استثناء البلاغات المحددة كحُلّت فعليًا' : 'استثناء البلاغ كحُل فعليًا'
    : 'إلغاء استثناء البلاغ';
  const description = isSetting
    ? isBulk
      ? 'ستُعامل البلاغات المحددة كمغلقة وغير مخترقة، ولن تؤثر تحديثات الاستيراد على استثناءاتها.'
      : 'سيُعامل البلاغ كمغلق وغير مخترق، ولن تؤثر تحديثات الاستيراد على هذا الاستثناء.'
    : 'سيعود البلاغ إلى حالته ومهلة SLA المحسوبة. اكتب سبب إلغاء الاستثناء للتدقيق.';

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedReason = reason.trim();
    if (trimmedReason) onSubmit(trimmedReason);
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="ticket-manual-resolution-title"
        className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl"
      >
        <h2 id="ticket-manual-resolution-title" className="text-lg font-bold text-slate-900">
          {title}
        </h2>
        {isBulk
          ? <p className="mt-1 text-sm text-slate-600">عدد البلاغات المحددة: {caseCount}</p>
          : <p className="mt-1 text-sm text-slate-600" dir="ltr">{caseId}</p>}
        <p className="mt-3 text-sm text-slate-700">
          {description}
        </p>
        <form className="mt-4 space-y-3" onSubmit={submit}>
          <label htmlFor="ticket-manual-resolution-reason" className="block text-sm font-medium text-slate-700">
            {isSetting ? 'سبب الحل الفعلي' : 'سبب إلغاء الاستثناء'} <span className="text-rose-700">*</span>
          </label>
          <textarea
            id="ticket-manual-resolution-reason"
            required
            autoFocus
            rows={4}
            maxLength={2000}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className="w-full rounded-lg border border-slate-300 p-3 text-sm text-slate-900 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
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
              disabled={pending || !reason.trim()}
              className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {pending ? 'جارٍ الحفظ…' : isSetting ? 'تأكيد الاستثناء' : 'تأكيد الإلغاء'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
