import { formatNumerals } from './format';

const defaultCoreSectionIds = ['header', 'services', 'summary', 'supervisors', 'cumulative', 'reports'];

interface ExportReportPdfOptions {
  singleLongPage?: boolean;
  sectionPages?: boolean;
  pageSectionGroups?: readonly (readonly string[])[];
  footerNote?: string;
  lastPageFooterNote?: string;
  sideBySideSectionGroups?: readonly (readonly string[])[];
  sectionOrder?: readonly string[];
  excludedSectionIds?: readonly string[];
  excludedSelectors?: readonly string[];
  latinNumerals?: boolean;
}

export function orderReportPdfSections<T>(
  sections: readonly { id: string; content: T }[],
  sectionOrder: readonly string[],
): Array<{ id: string; content: T }> {
  const rank = new Map(sectionOrder.map((id, index) => [id, index]));
  return sections
    .map((section, index) => ({ section, index }))
    .sort((left, right) => (
      (rank.get(left.section.id) ?? sectionOrder.length) - (rank.get(right.section.id) ?? sectionOrder.length)
      || left.index - right.index
    ))
    .map(({ section }) => section);
}

export function getSingleLongPageDimensions(imageSizes: readonly { width: number; height: number }[]) {
  const widthMm = 8.5 * 25.4;
  const heightMm = imageSizes.reduce(
    (total, image) => total + widthMm * image.height / image.width,
    0,
  );
  return { widthMm, heightMm };
}

export function groupReportPdfSections<T>(
  sections: readonly { id: string; content: T }[],
  sideBySideGroups: readonly (readonly string[])[],
): Array<{ sections: T[]; sideBySide: boolean }> {
  const remaining = new Set(sections);
  const groups: Array<{ sections: T[]; sideBySide: boolean }> = [];
  for (const section of sections) {
    if (!remaining.has(section)) continue;
    const sideBySideGroup = sideBySideGroups.find((group) => group.includes(section.id));
    const members = sideBySideGroup
      ? sideBySideGroup.flatMap((id) => {
        const member = sections.find((candidate) => candidate.id === id && remaining.has(candidate));
        return member ? [member] : [];
      })
      : [section];
    members.forEach((member) => remaining.delete(member));
    groups.push({ sections: members.map((member) => member.content), sideBySide: members.length > 1 });
  }
  return groups;
}

export function groupReportPdfSectionsByPage<T>(
  sections: readonly { id: string; content: T }[],
  pageSectionGroups: readonly (readonly string[])[],
): T[][] {
  const remaining = new Set(sections);
  const pages = pageSectionGroups.flatMap((group) => {
    const members = sections.filter((section) => group.includes(section.id) && remaining.has(section));
    members.forEach((member) => remaining.delete(member));
    return members.length ? [members.map(({ content }) => content)] : [];
  });
  const ungrouped = sections.filter((section) => remaining.has(section));
  if (ungrouped.length) pages.push(ungrouped.map(({ content }) => content));
  return pages;
}

function createTableFragment(
  section: HTMLElement,
  tableIndex: number,
  rows: readonly HTMLTableRowElement[],
  includePreamble: boolean,
): HTMLElement {
  const sourceTables = [...section.querySelectorAll('table')];
  const sourceTable = sourceTables[tableIndex];
  const fragment = section.cloneNode(false) as HTMLElement;
  if (includePreamble && sourceTable.parentElement === section) {
    for (const child of [...section.childNodes]) {
      if (child === sourceTable) break;
      fragment.appendChild(child.cloneNode(true));
    }
  } else {
    const sectionTitle = section.querySelector(':scope > h2');
    if (sectionTitle) fragment.appendChild(sectionTitle.cloneNode(true));

    const previousSubheading = [...section.querySelectorAll('h3')]
      .filter((heading) => Boolean(heading.compareDocumentPosition(sourceTable) & Node.DOCUMENT_POSITION_FOLLOWING))
      .pop();
    if (previousSubheading) fragment.appendChild(previousSubheading.cloneNode(true));
  }

  const table = sourceTable.cloneNode(false) as HTMLTableElement;
  const header = sourceTable.querySelector('thead');
  if (header) table.appendChild(header.cloneNode(true));
  const body = document.createElement('tbody');
  rows.forEach((row) => body.appendChild(row.cloneNode(true)));
  table.appendChild(body);
  fragment.appendChild(table);
  return fragment;
}

function splitSectionAtRows(
  section: HTMLElement,
  maximumHeight: number,
  host: HTMLElement,
): HTMLElement[] {
  const tables = [...section.querySelectorAll('table')];
  if (!tables.length) return [section.cloneNode(true) as HTMLElement];

  return tables.flatMap((table, tableIndex) => {
    const rows = [...table.querySelectorAll<HTMLTableRowElement>('tbody tr')];
    if (!rows.length) return [createTableFragment(section, tableIndex, rows, true)];
    const chunks: HTMLTableRowElement[][] = [];
    let currentRows: HTMLTableRowElement[] = [];

    for (const row of rows) {
      const candidateRows = [...currentRows, row];
      const candidate = createTableFragment(
        section,
        tableIndex,
        candidateRows,
        currentRows.length === 0 && tables.length === 1,
      );
      candidate.style.width = '1056px';
      host.appendChild(candidate);
      const fits = candidate.getBoundingClientRect().height <= maximumHeight;
      candidate.remove();
      if (!fits && currentRows.length) {
        chunks.push(currentRows);
        currentRows = [row];
      } else {
        currentRows = candidateRows;
      }
    }
    if (currentRows.length) chunks.push(currentRows);
    return chunks.map((chunk, index) => createTableFragment(
      section,
      tableIndex,
      chunk,
      index === 0 && tables.length === 1,
    ));
  });
}

function applyLatinNumerals(root: HTMLElement) {
  const textNodes = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = textNodes.nextNode();
  while (node) {
    node.textContent = formatNumerals(node.textContent ?? '', 'latin');
    node = textNodes.nextNode();
  }
}

/** Downloads the whole report element as one PNG, in the look of the long PDF page. */
export async function exportReportImage(reportElement: HTMLElement, fileName: string): Promise<void> {
  const { toPng } = await import('html-to-image');
  await document.fonts.ready;
  const clone = reportElement.cloneNode(true) as HTMLElement;
  clone.classList.add('report-export-mode', 'report-export-long-page');
  clone.style.width = '816px';
  clone.style.boxSizing = 'border-box';
  clone.style.transform = 'none';
  applyLatinNumerals(clone);
  const host = document.createElement('div');
  host.className = 'report-export-host';
  host.style.width = '816px';
  host.appendChild(clone);
  document.body.appendChild(host);
  try {
    const link = document.createElement('a');
    link.href = await toPng(clone, { pixelRatio: 2, cacheBust: true, backgroundColor: '#f4f6fb' });
    link.download = fileName;
    link.click();
  } finally {
    host.remove();
  }
}

export async function exportReportPdf(
  reportElement: HTMLElement,
  fileName: string,
  coreSectionIds: readonly string[] = defaultCoreSectionIds,
  options: ExportReportPdfOptions = {},
): Promise<void> {
  const [{ toPng }, { jsPDF }] = await Promise.all([
    import('html-to-image'),
    import('jspdf'),
  ]);
  await document.fonts.ready;
  const clone = reportElement.cloneNode(true) as HTMLElement;
  clone.classList.add('report-export-mode');
  if (options.singleLongPage) {
    clone.classList.add('report-export-long-page');
    clone.style.width = '816px';
    clone.style.boxSizing = 'border-box';
    clone.style.transform = 'none';
  }
  clone.querySelectorAll('.no-print').forEach((element) => element.remove());
  options.excludedSectionIds?.forEach((id) => {
    clone.querySelectorAll(`[data-section-id="${id}"]`).forEach((element) => element.remove());
  });
  options.excludedSelectors?.forEach((selector) => {
    clone.querySelectorAll(selector).forEach((element) => element.remove());
  });
  if (options.latinNumerals) {
    applyLatinNumerals(clone);
  }
  const host = document.createElement('div');
  host.className = 'report-export-host';
  if (options.singleLongPage) {
    host.style.width = '816px';
    host.style.boxSizing = 'border-box';
  }
  host.appendChild(clone);
  document.body.appendChild(host);
  try {
    const renderImage = async (
      element: HTMLElement,
      widthPx = 1100,
      backgroundColor = '#f4f6fb',
      exactDimensions = false,
    ) => {
      element.style.width = `${widthPx}px`;
      element.style.height = 'auto';
      if (exactDimensions) {
        element.style.boxSizing = 'border-box';
        element.style.transform = 'none';
      } else {
        element.style.setProperty('--report-export-scale', '1');
      }
      const dataUrl = await toPng(element, { pixelRatio: 2, cacheBust: true, backgroundColor });
      const image = new Image();
      image.src = dataUrl;
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('تعذر تجهيز صورة التقرير للتصدير.'));
      });
      return { dataUrl, image };
    };
    if (options.singleLongPage) {
      const sourceSections = orderReportPdfSections([...clone.children].map((section) => ({
        id: section.getAttribute('data-section-id') ?? '',
        content: section as HTMLElement,
      })), options.sectionOrder ?? []).map(({ content }) => content);
      const sectionGroups = groupReportPdfSections(sourceSections.map((section) => ({
        id: section.dataset.sectionId ?? '',
        content: section,
      })), options.sideBySideSectionGroups ?? []);
      if (!sectionGroups.length) throw new Error('لا توجد أقسام ظاهرة في التقرير لتصديرها.');
      clone.remove();
      const captures = sectionGroups.map(({ sections, sideBySide }) => {
        const capture = document.createElement('div');
        capture.className = 'report-design-page report-export-mode report-export-long-page report-export-section-capture';
        capture.style.boxSizing = 'border-box';
        capture.style.transform = 'none';
        capture.dir = clone.dir || 'rtl';
        if (sideBySide) {
          const pair = document.createElement('div');
          pair.className = 'report-export-side-by-side';
          pair.dir = 'rtl';
          sections.forEach((section) => pair.appendChild(section.cloneNode(true)));
          capture.appendChild(pair);
        } else {
          capture.appendChild(sections[0].cloneNode(true));
        }
        host.appendChild(capture);
        return capture;
      });
      const cssWidthPx = 816;
      const renderedCaptures: Array<{
        capture: HTMLElement;
        dataUrl: string;
        image: HTMLImageElement;
      }> = [];
      for (const capture of captures) {
        renderedCaptures.push({
          capture,
          ...await renderImage(capture, cssWidthPx, '#f4f6fb', true),
        });
      }
      const { widthMm, heightMm } = getSingleLongPageDimensions(
        renderedCaptures.map(({ image }) => image),
      );
      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: [widthMm, heightMm],
        compress: true,
      });
      let offsetMm = 0;
      for (const { capture, dataUrl, image } of renderedCaptures) {
        const imageHeightMm = widthMm * image.height / image.width;
        pdf.addImage(dataUrl, 'PNG', 0, offsetMm, widthMm, imageHeightMm);
        offsetMm += imageHeightMm;
        capture.remove();
      }
      pdf.save(fileName);
      return;
    }

    if (options.pageSectionGroups) {
      const pageWidthMm = 210;
      const pageHeightMm = 297;
      const marginMm = 12;
      const contentWidthMm = pageWidthMm - marginMm * 2;
      const contentHeightMm = pageHeightMm - marginMm * 2;
      const cssWidthPx = 1056;
      const cssPageHeight = contentHeightMm * cssWidthPx / contentWidthMm;
      const footerReservePx = 64;
      const maximumSectionHeight = cssPageHeight - footerReservePx;
      const sourceSections = [...clone.children] as HTMLElement[];
      const sections = sourceSections
        .filter((section) => section.dataset.sectionId)
        .map((section) => ({
          id: section.dataset.sectionId!,
          content: section,
        }));
      if (!sections.length) throw new Error('لا توجد أقسام ظاهرة في التقرير لتصديرها.');
      const groupedSections = groupReportPdfSectionsByPage(sections, options.pageSectionGroups);
      clone.remove();
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });

      const pages: HTMLElement[] = [];
      const startPage = () => {
        const page = document.createElement('div');
        page.className = 'ticket-period-pdf-page ticket-period-pdf-flow-page';
        page.dir = clone.dir || 'rtl';
        host.appendChild(page);
        pages.push(page);
        return page;
      };
      let page = startPage();

      for (const sectionGroup of groupedSections) {
        for (const sourceSection of sectionGroup) {
          const section = sourceSection.cloneNode(true) as HTMLElement;
          page.appendChild(section);
          if (page.scrollHeight > maximumSectionHeight) {
            section.remove();
            if (page.childElementCount) {
              page = startPage();
              page.appendChild(section);
            }
          }
          if (page.scrollHeight > maximumSectionHeight) {
            section.remove();
            const fragments = splitSectionAtRows(section, maximumSectionHeight, host);
            for (const fragment of fragments) {
              page.appendChild(fragment);
              if (page.scrollHeight > maximumSectionHeight) {
                fragment.remove();
                if (page.childElementCount) page = startPage();
                page.appendChild(fragment);
              }
            }
          }
        }
      }

      const nonEmptyPages = pages.filter((capture) => capture.childElementCount > 0);
      pages.filter((capture) => capture.childElementCount === 0).forEach((capture) => capture.remove());
      for (const [index, capture] of nonEmptyPages.entries()) {
        const footer = document.createElement('footer');
        footer.className = 'ticket-period-pdf-footer';
        const footerNote = index === nonEmptyPages.length - 1
          ? options.lastPageFooterNote ?? options.footerNote
          : options.footerNote;
        if (footerNote) {
          const note = document.createElement('p');
          note.textContent = footerNote;
          footer.appendChild(note);
        }
        const pageNumber = document.createElement('span');
        pageNumber.textContent = `صفحة ${index + 1} من ${nonEmptyPages.length}`;
        footer.appendChild(pageNumber);
        capture.appendChild(footer);
        capture.style.minHeight = `${cssPageHeight}px`;

        const { dataUrl, image } = await renderImage(capture, cssWidthPx, '#ffffff');
        if (index > 0) pdf.addPage();
        const scale = Math.min(contentWidthMm / image.width, contentHeightMm / image.height);
        const imageWidthMm = image.width * scale;
        const imageHeightMm = image.height * scale;
        pdf.addImage(
          dataUrl,
          'PNG',
          marginMm + (contentWidthMm - imageWidthMm) / 2,
          marginMm,
          imageWidthMm,
          imageHeightMm,
        );
        capture.remove();
      }
      pdf.save(fileName);
      return;
    }

    if (options.sectionPages) {
      const pageWidthMm = 210;
      const pageHeightMm = 297;
      const margin = 9;
      const contentWidthMm = pageWidthMm - margin * 2;
      const contentHeightMm = pageHeightMm - margin * 2;
      const cssWidthPx = 1056;
      const sourceSections = [...clone.children] as HTMLElement[];
      const sections = sourceSections.filter((section) => section.dataset.sectionId);
      if (!sections.length) throw new Error('لا توجد أقسام ظاهرة في التقرير لتصديرها.');
      clone.remove();
      const captures = sections.map((section, index) => {
        const capture = document.createElement('div');
        capture.className = 'ticket-period-pdf-page';
        capture.dir = clone.dir || 'rtl';
        capture.appendChild(section.cloneNode(true));
        const footer = document.createElement('footer');
        footer.className = 'ticket-period-pdf-footer';
        if (options.footerNote) {
          const note = document.createElement('p');
          note.textContent = options.footerNote;
          footer.appendChild(note);
        }
        const pageNumber = document.createElement('span');
        pageNumber.textContent = `صفحة ${index + 1} من ${sections.length}`;
        footer.appendChild(pageNumber);
        capture.appendChild(footer);
        host.appendChild(capture);
        return capture;
      });
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
      for (const [index, capture] of captures.entries()) {
        const { dataUrl, image } = await renderImage(capture, cssWidthPx);
        if (index > 0) pdf.addPage();
        const imageScale = Math.min(contentWidthMm / image.width, contentHeightMm / image.height);
        const imageWidthMm = image.width * imageScale;
        const imageHeightMm = image.height * imageScale;
        pdf.addImage(
          dataUrl,
          'PNG',
          (pageWidthMm - imageWidthMm) / 2,
          (pageHeightMm - imageHeightMm) / 2,
          imageWidthMm,
          imageHeightMm,
        );
        capture.remove();
      }
      pdf.save(fileName);
      return;
    }

    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    const margin = 9;
    const pageWidth = 210 - margin * 2;
    const pageHeight = 297 - margin * 2;
    const sections = [...clone.children] as HTMLElement[];
    const coreIds = new Set(coreSectionIds);
    const core = document.createElement('div');
    core.className = 'report-design-page report-export-mode report-export-page';
    sections.filter((section) => coreIds.has(section.dataset.sectionId ?? '') || !section.dataset.sectionId)
      .forEach((section) => core.appendChild(section.cloneNode(true)));
    host.appendChild(core);
    const addImagePage = async (element: HTMLElement, forceNewPage: boolean) => {
      const { dataUrl, image } = await renderImage(element);
      if (forceNewPage) pdf.addPage();
      const imageRatio = image.width / image.height;
      const widthImageHeight = pageWidth / imageRatio;
      const scale = Math.min(1, pageHeight / widthImageHeight);
      const imageWidth = pageWidth * scale;
      const imageHeight = widthImageHeight * scale;
      pdf.addImage(dataUrl, 'PNG', (210 - imageWidth) / 2, margin, imageWidth, Math.min(pageHeight, imageHeight));
    };
    await addImagePage(core, false);
    core.remove();
    for (const section of sections.filter((item) => !coreIds.has(item.dataset.sectionId ?? '') && item.dataset.sectionId)) {
      const page = document.createElement('div');
      page.className = 'report-design-page report-export-mode report-export-page';
      page.appendChild(section.cloneNode(true));
      host.appendChild(page);
      await addImagePage(page, true);
      page.remove();
    }
    pdf.save(fileName);
  } finally {
    host.remove();
  }
}
