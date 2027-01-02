import { describe, expect, it } from 'vitest';
import {
  duplicateMinistryRows,
  googleMapsUrl,
  isRiyadhCoordinate,
  mergeCoordinateColumns,
  schoolsWithMapCoordinates,
  toSlimMapSchool,
} from './schoolMap';

describe('school map data', () => {
  it('merges the two coordinate columns and keeps the source index of the others', () => {
    const columns = ['الزون', 'الشرقيات', 'الشماليات', 'البواب'].map((header, index) => ({ header, index }));
    expect(mergeCoordinateColumns(columns)).toEqual([
      { header: 'الزون', index: 0 },
      { header: 'الموقع', index: 1 },
      { header: 'البواب', index: 3 },
    ]);
    const withoutLatitude = columns.filter(({ header }) => header !== 'الشماليات');
    expect(mergeCoordinateColumns(withoutLatitude)).toEqual(withoutLatitude);
  });

  it('links to Google Maps with latitude first, only for valid coordinates', () => {
    expect(googleMapsUrl(24.7, 46.6)).toBe('https://www.google.com/maps/search/?api=1&query=24.7,46.6');
    expect(googleMapsUrl(null, 46.6)).toBeNull();
    expect(googleMapsUrl(46.6, 24.7)).toBeNull();
  });

  it('projects only the fields needed by the map', () => {
    expect(toSlimMapSchool({
      id: 'one',
      school_name: 'مدرسة',
      ministry_number: '10',
      latitude: 24.7,
      longitude: 46.6,
      size_source: 'small_plus',
      size_calc: 'medium',
      building_type: 'مستقل',
      plan_scope: true,
    })).toEqual({
      id: 'one',
      name: 'مدرسة',
      ministryNumber: '10',
      latitude: 24.7,
      longitude: 46.6,
      size: 'small_plus',
      buildingType: 'مستقل',
      planScope: true,
    });
  });
  it('creates a map marker candidate for each school with a valid Riyadh coordinate', () => {
    const schools = [
      { id: 'one', latitude: 24.7, longitude: 46.6 },
      { id: 'two', latitude: 24.9, longitude: 47.1 },
      { id: 'missing', latitude: null, longitude: null },
      { id: 'outside', latitude: 33.5, longitude: -112.1 },
    ];

    expect(schoolsWithMapCoordinates(schools).map(({ id }) => id)).toEqual(['one', 'two']);
  });

  it('checks bounds and groups duplicate numbers by source row', () => {
    expect(isRiyadhCoordinate(24.7, 46.6)).toBe(true);
    expect(isRiyadhCoordinate(26, 46.6)).toBe(false);
    expect(duplicateMinistryRows([
      { ministry_number: '95183', source_row: 118 },
      { ministry_number: '95183', source_row: 117 },
      { ministry_number: '95184', source_row: 119 },
    ])).toEqual([{ ministryNumber: '95183', rows: [117, 118] }]);
  });

  it('ignores retired rows and duplicate observations of the same source row', () => {
    expect(duplicateMinistryRows([
      { ministry_number: '95183', source_row: 117, missing_from_sheet_at: null },
      { ministry_number: '95183', source_row: 117, missing_from_sheet_at: null },
      { ministry_number: '95183', source_row: 118, missing_from_sheet_at: '2026-11-08' },
      { ministry_number: '95183', source_row: 119, missing_from_sheet_at: null },
    ])).toEqual([{ ministryNumber: '95183', rows: [117, 119] }]);
  });

  it('keeps the legitimate live 95183 duplicate across source rows 117 and 118', () => {
    expect(duplicateMinistryRows([
      { ministry_number: '95183', source_row: 117, missing_from_sheet_at: null },
      { ministry_number: '95183', source_row: 118, missing_from_sheet_at: null },
    ])).toEqual([{ ministryNumber: '95183', rows: [117, 118] }]);
  });
});
