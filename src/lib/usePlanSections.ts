import { useQuery } from '@tanstack/react-query';
import { loadPlanSections } from './activePlanIds';

export function usePlanSections() {
  return useQuery({
    queryKey: ['plan-sections'],
    queryFn: loadPlanSections,
    staleTime: 30_000,
  });
}
