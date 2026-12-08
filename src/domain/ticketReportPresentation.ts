export const CATEGORY_COMPLIANCE_SCALE_MIN = 90;
export const CATEGORY_COMPLIANCE_SCALE_MAX = 100;

/**
 * Maps a compliance percent onto a bar width (0–100) using the 90%–100% scale,
 * so the difference between e.g. 93% and 98% is visible.
 */
export function scaleCompliancePercent(
  value: number | null,
  min = CATEGORY_COMPLIANCE_SCALE_MIN,
  max = CATEGORY_COMPLIANCE_SCALE_MAX,
): number {
  if (value === null || !Number.isFinite(value) || max <= min) return 0;
  const scaled = ((value - min) / (max - min)) * 100;
  return Math.max(0, Math.min(100, scaled));
}

/** Least compliant first; empty compliance last; ties by larger volume then name. */
export function sortByLeastCompliant<T extends { category: string; total: number; compliancePercent: number | null }>(
  items: readonly T[],
): T[] {
  return [...items].sort((a, b) => (
    (a.compliancePercent ?? Number.POSITIVE_INFINITY) - (b.compliancePercent ?? Number.POSITIVE_INFINITY)
    || b.total - a.total
    || a.category.localeCompare(b.category, 'ar')
  ));
}

/** First two words of a person's name, for compact report rows. */
export function shortPersonName(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).join(' ');
}
