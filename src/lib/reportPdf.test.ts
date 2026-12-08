import { describe, expect, it } from 'vitest';
import {
  getSingleLongPageDimensions,
  groupReportPdfSections,
  groupReportPdfSectionsByPage,
  orderReportPdfSections,
} from './reportPdf';

describe('getSingleLongPageDimensions', () => {
  it('uses an exact 8.5-inch width and sums rendered content heights without a minimum page height', () => {
    const dimensions = getSingleLongPageDimensions([
      { width: 1632, height: 816 },
      { width: 1632, height: 408 },
    ]);

    expect(dimensions.widthMm).toBeCloseTo(215.9, 10);
    expect(dimensions.heightMm).toBeCloseTo(161.925, 10);
    expect(dimensions.heightMm).toBeLessThan(279.4);
  });
});

describe('orderReportPdfSections', () => {
  it('orders requested sections first and preserves unspecified section order', () => {
    const sections = ['header', 'trend', 'supervisors', 'notes', 'cards']
      .map((id) => ({ id, content: id }));

    expect(orderReportPdfSections(sections, ['header', 'cards', 'supervisors', 'trend'])).toEqual([
      { id: 'header', content: 'header' },
      { id: 'cards', content: 'cards' },
      { id: 'supervisors', content: 'supervisors' },
      { id: 'trend', content: 'trend' },
      { id: 'notes', content: 'notes' },
    ]);
  });
});

describe('visible side-by-side sections', () => {
  it('groups the supervisor sections together and preserves other section order', () => {
    const sections = ['header', 'supervisors', 'cumulative', 'cleaning-supervisors', 'reports']
      .map((id) => ({ id, content: id }));

    expect(groupReportPdfSections(sections, [['supervisors', 'cleaning-supervisors']])).toEqual([
      { sections: ['header'], sideBySide: false },
      { sections: ['supervisors', 'cleaning-supervisors'], sideBySide: true },
      { sections: ['cumulative'], sideBySide: false },
      { sections: ['reports'], sideBySide: false },
    ]);
  });
});

describe('groupReportPdfSectionsByPage', () => {
  it('keeps report sections in their requested page-flow groups and preserves ungrouped sections', () => {
    const sections = ['header', 'key-points', 'cards', 'trend', 'categories', 'timing', 'schools', 'supervisors', 'notes']
      .map((id) => ({ id, content: id }));

    expect(groupReportPdfSectionsByPage(sections, [
      ['header', 'key-points', 'cards', 'trend'],
      ['categories', 'timing'],
      ['schools'],
      ['supervisors'],
    ])).toEqual([
      ['header', 'key-points', 'cards', 'trend'],
      ['categories', 'timing'],
      ['schools'],
      ['supervisors'],
      ['notes'],
    ]);
  });
});

describe('groupReportPdfSections', () => {
  it('keeps a visible supervisor section in its own group when the other is hidden', () => {
    expect(groupReportPdfSections(
      [{ id: 'supervisors', content: 'maintenance' }],
      [['supervisors', 'cleaning-supervisors']],
    )).toEqual([{ sections: ['maintenance'], sideBySide: false }]);
  });
});
