import type { UnmappedTicketLayer } from './unmappedTicketLayers';

export function UnmappedTicketLayersAlert({ layers }: { layers: readonly UnmappedTicketLayer[] }) {
  if (!layers.length) return null;
  const examples = [...layers]
    .sort((left, right) => right.ticket_count - left.ticket_count || left.display_text.localeCompare(right.display_text, 'ar'))
    .slice(0, 3);

  return (
    <section role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      <h2 className="font-bold">توجد {layers.length} نصوص طبقات غير مربوطة</h2>
      <p className="mt-1">حُفظت البلاغات بهذه النصوص وتُصنّف «غير مصنّف» إلى أن تُربط بفئة.</p>
      <ul className="mt-2 grid gap-1">
        {examples.map((layer) => (
          <li key={`${layer.kind}|${layer.display_text}`} className="flex flex-wrap justify-between gap-2">
            <span>{layer.kind === 'layer2' ? 'الطبقة 2' : 'الطبقة 3'}: {layer.display_text}</span>
            <span>{layer.ticket_count} بلاغ</span>
          </li>
        ))}
      </ul>
      {layers.length > examples.length && <p className="mt-1">وأكثر من {examples.length} نصوص أخرى.</p>}
    </section>
  );
}
