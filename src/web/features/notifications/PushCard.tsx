// Push permission card (ux-flows §2.4 "Browser push: ขอสิทธิ์"). One component for the bell panel
// (dismissible with "ไว้ทีหลัง"/"ซ่อน") and the settings page (not dismissible).
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Spinner, useToast } from '../../../ui/index.ts';
import { notificationsApi } from '../../api-client/index.ts';
import { reasonText } from '../../copy/messages.th.ts';
import { NOTIF_COPY } from './copy/notifications.th.ts';
import { disablePush, enablePush, readState, type PushState } from './push-client.ts';

export function usePushState() {
  const [state, setState] = useState<PushState>('checking');
  const [publicKey, setKey] = useState<string | null>(null);
  const reload = useCallback(async () => {
    const r = await readState();
    setState(r.state);
    setKey(r.publicKey);
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { state, setState, publicKey, reload };
}

const TEXT: Record<Exclude<PushState, 'checking'>, { title: string; body: string }> = {
  default: {
    title: 'รับแจ้งเตือนแม้ไม่ได้เปิดหน้านี้',
    body: 'เครื่องนี้จะเด้งแจ้งเมื่อมีการจองใหม่จากเว็บ หรือลูกค้าใกล้เวลาแต่ยังไม่ยืนยัน แม้ปิดแท็บไว้ เมื่อกดปุ่ม เบราว์เซอร์จะถามสิทธิ์ 1 ครั้ง',
  },
  subscribed: {
    title: 'เปิดแล้วบนอุปกรณ์นี้',
    body: 'เครื่องนี้จะเด้งแจ้งตามเรื่องที่เลือกในหน้าตั้งค่า ข้อความบนเครื่องไม่แสดงเบอร์โทรลูกค้า',
  },
  off: {
    title: 'ปิดการแจ้งเตือนบนอุปกรณ์นี้แล้ว',
    body: 'กระดิ่งในหน้านี้ยังทำงานตามปกติ เปิดอีกครั้งได้โดยไม่ต้องให้สิทธิ์ใหม่',
  },
  denied: {
    title: 'เบราว์เซอร์บล็อกการแจ้งเตือนของเว็บนี้',
    body: 'ระบบขอสิทธิ์ซ้ำเองไม่ได้ เปิดได้จากการตั้งค่าของเบราว์เซอร์: 1. กดไอคอนหน้าช่องที่อยู่เว็บ (รูปแม่กุญแจหรือรูปปรับค่า) 2. ที่ "การแจ้งเตือน" เลือก "อนุญาต" 3. โหลดหน้านี้ใหม่ แล้วกลับมาที่หน้าตั้งค่าการแจ้งเตือน · ระหว่างนี้กระดิ่งในหน้านี้ยังทำงานตามปกติ',
  },
  unsupported: {
    title: 'เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือนบนเครื่อง',
    body: 'กระดิ่งในหน้านี้ยังแจ้งเตือนได้ตามปกติขณะเปิดหน้าไว้ ถ้าต้องการให้เด้งแม้ปิดหน้า ให้เปิดระบบด้วย Chrome, Edge, Firefox หรือ Safari รุ่นล่าสุด',
  },
  'ios-needs-install': {
    title: 'ต้องเพิ่มเว็บนี้ไปยังหน้าจอโฮมก่อน',
    body: 'iPhone และ iPad (iOS 16.4 ขึ้นไป) รับแจ้งเตือนจากเว็บได้เมื่อเปิดจากไอคอนบนหน้าจอโฮมเท่านั้น: 1. ใน Safari กดปุ่มแชร์ 2. เลือก "เพิ่มไปยังหน้าจอโฮม" แล้วกด "เพิ่ม" 3. เปิดระบบจากไอคอนบนหน้าจอโฮม แล้วกด "เปิดการแจ้งเตือน" อีกครั้ง',
  },
  'server-off': {
    title: 'ระบบยังไม่เปิดการแจ้งเตือนบนเครื่อง',
    body: 'ตอนนี้ร้านยังไม่ได้เปิดการแจ้งเตือนแบบเด้งบนเครื่อง กระดิ่งในหน้านี้ยังแจ้งเตือนได้ตามปกติขณะเปิดหน้าไว้',
  },
  error: {
    title: 'ตั้งค่าการแจ้งเตือนบนเครื่องไม่สำเร็จ',
    body: 'กรุณาลองอีกครั้ง ถ้ายังไม่ได้ ให้ตรวจว่าเครือข่ายไม่ได้บล็อกการแจ้งเตือน · กระดิ่งในหน้านี้ยังทำงานตามปกติ',
  },
};

// The bell panel is small: long how-to text stays on the settings page; the panel says where to find it.
const PANEL_BODY: Partial<Record<PushState, string>> = {
  denied: 'วิธีเปิดดูได้ที่ "ตั้งค่าการแจ้งเตือน" ด้านล่าง · กระดิ่งยังทำงานตามปกติ',
  unsupported: 'กระดิ่งยังแจ้งเตือนได้ตามปกติขณะเปิดหน้านี้ไว้',
  'ios-needs-install': 'วิธีตั้งค่าดูได้ที่ "ตั้งค่าการแจ้งเตือน" ด้านล่าง',
  'server-off': 'กระดิ่งยังแจ้งเตือนได้ตามปกติขณะเปิดหน้านี้ไว้',
};

export function PushCard({ placement, onDismiss, onChanged }: {
  placement: 'panel' | 'settings';
  onDismiss?: () => void;
  /** Called after subscribe/unsubscribe (settings reloads the device list). */
  onChanged?: () => void;
}) {
  const push = usePushState();
  const toast = useToast();
  const [busy, setBusy] = useState<null | 'enable' | 'disable' | 'test'>(null);
  const [note, setNote] = useState('');
  const headRef = useRef<HTMLHeadingElement>(null);
  const enableRef = useRef<HTMLButtonElement>(null);

  if (push.state === 'checking') {
    return (
      <div className="ui-card notif-push" aria-busy="true" data-testid="push-card">
        <p className="ui-row u-small u-muted"><Spinner /> กำลังตรวจสอบการแจ้งเตือนบนเครื่องนี้…</p>
      </div>
    );
  }

  const t = TEXT[push.state];
  const inPanel = placement === 'panel';
  const otherBusy = busy !== null;

  async function onEnable() {
    if (!push.publicKey) return;
    setBusy('enable');
    const next = await enablePush(push.publicKey);
    setBusy(null);
    push.setState(next);
    if (next === 'default') {
      setNote('ยังไม่ได้เปิดการแจ้งเตือน กด "เปิดการแจ้งเตือน" ได้อีกครั้ง');
      enableRef.current?.focus();
      return;
    }
    setNote(next === 'subscribed' ? 'เปิดการแจ้งเตือนบนอุปกรณ์นี้แล้ว' : '');
    onChanged?.();
    requestAnimationFrame(() => headRef.current?.focus());
  }
  async function onDisable() {
    setBusy('disable');
    const ok = await disablePush();
    setBusy(null);
    if (ok) {
      push.setState('off');
      setNote('ปิดการแจ้งเตือนบนอุปกรณ์นี้แล้ว');
      onChanged?.();
      requestAnimationFrame(() => headRef.current?.focus());
    } else {
      toast({ text: 'ปิดการแจ้งเตือนไม่สำเร็จ กรุณาลองอีกครั้ง', tone: 'error' });
    }
  }
  async function onTest() {
    setBusy('test');
    const r = await notificationsApi.test();
    setBusy(null);
    if (r.ok) toast({ text: NOTIF_COPY.testSent });
    else toast({ text: reasonText(r.error.code, {}, 'staff'), tone: 'error' });
  }

  const dismiss = onDismiss && inPanel ? (
    <Button variant="tertiary" onClick={onDismiss} data-testid="push-dismiss">{push.state === 'default' ? 'ไว้ทีหลัง' : 'ซ่อน'}</Button>
  ) : null;

  let actions = null;
  if (push.state === 'default' || push.state === 'error') {
    actions = (
      <>
        {dismiss}
        <Button ref={enableRef} variant="primary" icon="bell" loading={busy === 'enable'} loadingLabel="กำลังเปิด…" onClick={onEnable} data-testid="push-enable">
          {push.state === 'error' ? 'ลองอีกครั้ง' : 'เปิดการแจ้งเตือน'}
        </Button>
      </>
    );
  } else if (push.state === 'off') {
    actions = (
      <>
        {dismiss}
        <Button ref={enableRef} variant={inPanel ? 'secondary' : 'primary'} icon="bell" loading={busy === 'enable'} loadingLabel="กำลังเปิด…" onClick={onEnable} data-testid="push-enable">เปิดอีกครั้ง</Button>
      </>
    );
  } else if (push.state === 'subscribed') {
    actions = (
      <>
        <Button variant="secondary" loading={busy === 'test'} loadingLabel="กำลังส่ง…" inactive={otherBusy && busy !== 'test'} onClick={onTest} data-testid="push-test">ส่งทดสอบ</Button>
        <Button variant="tertiary-danger" loading={busy === 'disable'} loadingLabel="กำลังปิด…" inactive={otherBusy && busy !== 'disable'} onClick={onDisable} data-testid="push-disable">ปิดบนอุปกรณ์นี้</Button>
      </>
    );
  } else {
    actions = dismiss;
  }

  // In the panel, only states that ask something of the user are shown (subscribed is a settings concern).
  if (inPanel && push.state === 'subscribed') return null;

  return (
    <section className="ui-card notif-push" data-state={push.state} data-testid="push-card" aria-labelledby="push-card-title">
      <h3 id="push-card-title" ref={headRef} tabIndex={-1} className="notif-push__title">{t.title}</h3>
      <p className="u-small">{inPanel ? PANEL_BODY[push.state] ?? t.body : t.body}</p>
      {actions ? <div className="ui-row">{actions}</div> : null}
      <p className="u-sr" aria-live="polite">{note}</p>
    </section>
  );
}
