// ToastRegion is in the DOM from page load. Success toasts: role="status", auto-hide after 5 s, paused
// on hover/focus. Error toasts and toasts with an action: role="alert" / never auto-hide (docs/ux-flows.md §2.7).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from './Button.tsx';

export interface ToastInput {
  text: string;
  tone?: 'success' | 'error';
  action?: { label: string; onPress: () => void };
}
interface ToastItem extends ToastInput {
  id: number;
}

const ToastContext = createContext<(t: ToastInput) => void>(() => {});
export const useToast = () => useContext(ToastContext);

const AUTO_HIDE_MS = 5000;

function ToastView({ item, onClose }: { item: ToastItem; onClose: () => void }) {
  const [paused, setPaused] = useState(false);
  const sticky = item.tone === 'error' || !!item.action;
  const remaining = useRef(AUTO_HIDE_MS);
  const startedAt = useRef(0);
  useEffect(() => {
    if (sticky || paused) return;
    startedAt.current = performance.now();
    const t = setTimeout(onClose, remaining.current);
    return () => {
      clearTimeout(t);
      remaining.current -= performance.now() - startedAt.current;
    };
  }, [sticky, paused, onClose]);
  return (
    <div
      className="ui-toast"
      data-tone={item.tone ?? 'success'}
      role={item.tone === 'error' ? 'alert' : 'status'}
      data-testid="toast"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <p className="ui-toast__text">{item.text}</p>
      {item.action ? (
        <Button variant="secondary" onClick={() => { item.action?.onPress(); onClose(); }}>{item.action.label}</Button>
      ) : null}
      {sticky ? <Button variant="tertiary" iconOnly icon="close" aria-label="ปิดข้อความ" onClick={onClose} /> : null}
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const push = useCallback((t: ToastInput) => {
    const id = nextId.current++;
    setItems((prev) => [...prev.slice(-2), { ...t, id }]);
  }, []);
  const remove = useCallback((id: number) => setItems((prev) => prev.filter((x) => x.id !== id)), []);
  const value = useMemo(() => push, [push]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="ui-toasts" aria-label="ข้อความแจ้งผล">
        {items.map((it) => <ToastView key={it.id} item={it} onClose={() => remove(it.id)} />)}
      </div>
    </ToastContext.Provider>
  );
}
