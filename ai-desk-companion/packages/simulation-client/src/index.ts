import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export * from './api';
export * from './store';
export * from './controls';
export * from './mic';

/** Cached REST resource keyed by the first path segment, so `data.changed` events refresh it. */
export function useResource<T>(key: string, path: string | null = `/${key}`, refetchMs?: number) {
  return useQuery({ queryKey: [key, path], queryFn: () => api<T>(path!), enabled: path !== null, refetchInterval: refetchMs });
}
