import { AlertTriangle } from 'lucide-react';
import { useDisplayFormat } from '../../app/useDisplayFormat';

const REASONS = {
  'file-without-column': 'الملف المرفوع لا يحتوي على عمود «تاريخ التعديل».',
  file: 'خانة «تاريخ التعديل» فارغة أو غير صالحة لهذه البلاغات في الملف.',
  database: 'تاريخ التعديل غير محفوظ لهذه البلاغات.',
};

export function TicketModifiedDateAlert({
  caseIds,
  source = 'database',
}: {
  caseIds: readonly string[];
  source?: keyof typeof REASONS;
}) {
  const { formatNumber } = useDisplayFormat();
  if (!caseIds.length) return null;
  return (
    <div role="alert" className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 space-y-1">
        <p className="font-bold">يلزم إعادة رفع البلاغات مع عمود «تاريخ التعديل» (عدد البلاغات: {formatNumber(caseIds.length)})</p>
        <p>
          حالة SLM لها «ضمن المهلة الزمنية» رغم انتهاء المهلة من تاريخ الإنشاء، أي أن البلاغ عُدّل وبدأت له مهلة جديدة.
          {' '}{REASONS[source]} لن تُحسب مخترقة، ولا يمكن حساب مهلتها الجديدة حتى يُرفع التاريخ.
        </p>
        <p className="break-words"><bdi dir="ltr">{caseIds.slice(0, 20).join(', ')}</bdi>{caseIds.length > 20 && ` و${formatNumber(caseIds.length - 20)} غيرها`}</p>
      </div>
    </div>
  );
}
