import { describe, expect, it } from 'vitest';
import { scaleCompliancePercent, shortPersonName, sortByLeastCompliant } from './ticketReportPresentation';

describe('scaleCompliancePercent', () => {
  it('maps 90–100 onto 0–100', () => {
    expect(scaleCompliancePercent(90)).toBe(0);
    expect(scaleCompliancePercent(95)).toBe(50);
    expect(scaleCompliancePercent(100)).toBe(100);
    expect(scaleCompliancePercent(93)).toBeCloseTo(30);
    expect(scaleCompliancePercent(98)).toBeCloseTo(80);
  });

  it('clamps values outside the scale and handles missing values', () => {
    expect(scaleCompliancePercent(80)).toBe(0);
    expect(scaleCompliancePercent(120)).toBe(100);
    expect(scaleCompliancePercent(null)).toBe(0);
    expect(scaleCompliancePercent(Number.NaN)).toBe(0);
  });
});

describe('sortByLeastCompliant', () => {
  it('orders by lowest compliance, empty last, then by volume', () => {
    const sorted = sortByLeastCompliant([
      { category: 'أ', total: 10, compliancePercent: 100 },
      { category: 'ب', total: 5, compliancePercent: null },
      { category: 'ج', total: 20, compliancePercent: 93.4 },
      { category: 'د', total: 50, compliancePercent: 100 },
    ]);
    expect(sorted.map(({ category }) => category)).toEqual(['ج', 'د', 'أ', 'ب']);
  });
});

describe('shortPersonName', () => {
  it('keeps the first two words', () => {
    expect(shortPersonName('  محمد سيف الدين احمد ')).toBe('محمد سيف');
    expect(shortPersonName('علي')).toBe('علي');
  });
});
