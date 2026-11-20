import { useEffect } from 'react';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useRealtime } from '../contexts/RealtimeContext';

/**
 * Invalidates the given query keys whenever a realtime event arrives so the
 * dashboard reflects new telemetry without a manual refresh.
 */
export function useRealtimeRefresh(keys: QueryKey[]): void {
  const { lastEvent } = useRealtime();
  const queryClient = useQueryClient();
  const serialized = JSON.stringify(keys);

  useEffect(() => {
    if (!lastEvent) return;
    const parsed = JSON.parse(serialized) as QueryKey[];
    for (const key of parsed) {
      queryClient.invalidateQueries({ queryKey: key });
    }
  }, [lastEvent, queryClient, serialized]);
}
