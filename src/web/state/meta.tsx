// Public meta (rooms, rules, shop contact) loaded once for the customer area.
import { createContext, useContext, type ReactNode } from 'react';
import type { MetaResponse } from '../../contracts/api-types.ts';
import { publicApi } from '../api-client/index.ts';
import { useResource, type Resource } from './resource.ts';

const MetaContext = createContext<Resource<MetaResponse> | null>(null);

export function MetaProvider({ children }: { children: ReactNode }) {
  const meta = useResource('meta', publicApi.meta);
  return <MetaContext.Provider value={meta}>{children}</MetaContext.Provider>;
}

export function useMeta(): Resource<MetaResponse> {
  const v = useContext(MetaContext);
  if (!v) throw new Error('useMeta outside MetaProvider');
  return v;
}
