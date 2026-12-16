// Past-customer suggestions for the staff "ชื่อผู้จอง" field: asks GET /api/staff/customers 250 ms after typing
// stops, from 2 characters, and drops answers that arrive after a newer query (stale results never show).
import { useEffect, useRef, useState } from 'react';
import type { CustomerSuggestion } from '../../../contracts/api-types.ts';
import { staffApi } from '../../../web/api-client/index.ts';

const MIN_CHARS = 2;
const DEBOUNCE_MS = 250;

export function useCustomerSuggest(text: string, enabled: boolean): readonly CustomerSuggestion[] {
  const [items, setItems] = useState<readonly CustomerSuggestion[]>([]);
  const seq = useRef(0);
  useEffect(() => {
    const q = text.trim();
    const mine = ++seq.current;
    if (!enabled || q.length < MIN_CHARS) {
      setItems([]);
      return undefined;
    }
    const t = setTimeout(async () => {
      const res = await staffApi.customers(q);
      if (mine !== seq.current) return;
      setItems(res.ok ? res.data.customers : []);
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [text, enabled]);
  return items;
}
