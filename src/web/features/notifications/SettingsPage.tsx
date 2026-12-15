// /staff/settings/notifications (ux-flows §2.4 "หน้าตั้งค่า"): this device → what pops up → devices.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, EmptyState, LoadErrorPanel, PageTitle, Skeleton, Switch, useDelayedSkeleton, useToast } from '../../../ui/index.ts';
import type { NotificationType } from '../../../domain/index.ts';
import type { ListPushSubscriptionsResponse, PushDeviceView } from '../../../contracts/api-types.ts';
import { notificationsApi, type ApiResult } from '../../api-client/index.ts';
import { pushPrefsApi, type PushPrefsResult } from '../../api-client/push-prefs.ts';
import { formatDayMonthYear, dateOfIso } from '../../format.ts';
import { Link } from '../../router.tsx';
import { useResource } from '../../state/resource.ts';
import { useSession } from '../../state/session.tsx';
import { NOTIF_COPY, SETTINGS_ORDER, TYPE_UI } from './copy/notifications.th.ts';
import { PushCard } from './PushCard.tsx';
import { currentEndpoint, disablePush } from './push-client.ts';
import { useNotificationsOptional } from './state.tsx';
import '../../../ui/notif-kit.css';
import './notifications.css';

export default function NotificationSettingsPage() {
  const ctx = useNotificationsOptional();
  const pushEnabled = ctx?.pushEnabled ?? false;
  const [deviceKey, setDeviceKey] = useState(0);
  if (!ctx) {
    return (
      <div className="ui-stack notif-settings" data-testid="notif-settings">
        <PageTitle>การแจ้งเตือน</PageTitle>
        <p>ระบบแจ้งเตือนปิดอยู่ในตอนนี้</p>
        <Link to="/staff" className="ui-btn ui-btn--primary">กลับไปตารางห้อง</Link>
      </div>
    );
  }
  return (
    <div className="ui-stack ui-stack--lg notif-settings" data-testid="notif-settings">
      <div className="ui-stack ui-stack--sm">
        <Link to="/staff" className="ui-link-btn">กลับไปตารางห้อง</Link>
        <PageTitle>การแจ้งเตือน</PageTitle>
        <p className="u-muted">กระดิ่งในหน้าตารางห้องแสดงทุกเรื่องเสมอ หน้านี้ใช้เปิดการแจ้งเตือนบนอุปกรณ์นี้ และเลือกว่าเรื่องไหนจะเด้งบนเครื่อง</p>
      </div>
      {!pushEnabled ? (
        <Alert tone="info" role="none" title="ระบบยังไม่เปิดการแจ้งเตือนบนเครื่อง">
          กระดิ่งในหน้าร้านยังแจ้งเตือนได้ตามปกติขณะเปิดหน้าไว้
        </Alert>
      ) : (
        <>
          <section className="ui-stack ui-stack--sm" aria-labelledby="sec-device">
            <h2 id="sec-device">อุปกรณ์นี้</h2>
            <PushCard placement="settings" onChanged={() => setDeviceKey((k) => k + 1)} />
            <p className="u-small u-muted">{NOTIF_COPY.privacy}</p>
          </section>
          <TypeSwitches />
          <Devices reloadKey={deviceKey} onThisDeviceRemoved={() => setDeviceKey((k) => k + 1)} />
        </>
      )}
    </div>
  );
}

function TypeSwitches() {
  const { user } = useSession();
  const isOwner = user?.role === 'OWNER';
  const [prefs, setPrefs] = useState<PushPrefsResult | null>(null);
  const [saving, setSaving] = useState<NotificationType | null>(null);
  const [errorFor, setErrorFor] = useState<NotificationType | null>(null);
  const [note, setNote] = useState('');
  useEffect(() => {
    void pushPrefsApi.get().then(setPrefs);
  }, []);

  async function toggle(type: NotificationType, next: boolean) {
    setSaving(type);
    setErrorFor(null);
    const ok = await pushPrefsApi.set(type, next);
    setSaving(null);
    if (!ok) {
      setErrorFor(type);
      return;
    }
    setPrefs((p) => (p && p.available ? { available: true, prefs: { ...p.prefs, [type]: next } } : p));
    setNote(`${next ? 'เปิด' : 'ปิด'}การเด้งบนเครื่องเรื่อง "${TYPE_UI[type].label}" แล้ว`);
  }

  return (
    <section className="ui-stack ui-stack--sm" aria-labelledby="sec-types">
      <h2 id="sec-types">เรื่องที่จะเด้งบนเครื่อง</h2>
      <p className="u-small u-muted">ใช้กับทุกอุปกรณ์ที่เปิดการแจ้งเตือนไว้ เรื่องที่ปิดไว้ยังขึ้นที่กระดิ่งตามปกติ</p>
      <Card>
        {prefs === null ? (
          <div aria-busy="true"><Skeleton count={3} minHeight="44px" /></div>
        ) : (
          <div className="ui-stack ui-stack--sm">
            {!prefs.available ? <Alert tone="neutral" role="none" testId="push-prefs-unavailable">{prefs.reason}</Alert> : null}
            {SETTINGS_ORDER.map((type) => {
              const ui = TYPE_UI[type];
              const ownerBlocked = ui.ownerOnly && !isOwner;
              const reason = ownerBlocked ? 'เฉพาะเจ้าของร้าน · พนักงานไม่ได้รับเรื่องนี้' : !prefs.available ? 'ยังเปลี่ยนไม่ได้' : null;
              const checked = ownerBlocked ? false : prefs.available ? prefs.prefs[type] !== false : true;
              return (
                <Switch
                  key={type}
                  label={`${ui.label}${ui.ownerOnly ? ' (OWNER)' : ''}`}
                  description={ui.description}
                  checked={checked}
                  loading={saving === type}
                  disabledReason={reason}
                  error={errorFor === type ? 'บันทึกไม่สำเร็จ ค่าเดิมยังอยู่ กรุณาลองอีกครั้ง' : null}
                  testId={`push-type-${type}`}
                  onToggle={() => void toggle(type, !checked)}
                />
              );
            })}
          </div>
        )}
      </Card>
      <p className="u-sr" aria-live="polite">{note}</p>
    </section>
  );
}

function Devices({ reloadKey, onThisDeviceRemoved }: { reloadKey: number; onThisDeviceRemoved: () => void }) {
  const toast = useToast();
  const headRef = useRef<HTMLHeadingElement>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const fetcher = useCallback(async (): Promise<ApiResult<ListPushSubscriptionsResponse>> => {
    const ep = await currentEndpoint();
    return notificationsApi.devices(ep ?? undefined);
  }, []);
  const res = useResource(`devices:${reloadKey}`, fetcher);
  const showSkeleton = useDelayedSkeleton(res.loading);

  async function remove(d: PushDeviceView) {
    const name = d.uaLabel ?? 'อุปกรณ์ไม่ทราบชื่อ';
    setRemoving(d.subscriptionId);
    let ok: boolean;
    if (d.isThisDevice) {
      ok = await disablePush();
    } else {
      // The API deletes by endpoint, and only the browser that owns a subscription knows its endpoint.
      ok = false;
    }
    setRemoving(null);
    if (ok) {
      toast({ text: `เลิกใช้ ${name} แล้ว · เครื่องนั้นจะไม่ได้รับแจ้งเตือนอีก` });
      if (d.isThisDevice) onThisDeviceRemoved();
      else await res.reload();
      headRef.current?.focus();
    } else {
      toast({ text: `เลิกใช้ ${name} ไม่สำเร็จ กรุณาลองอีกครั้ง`, tone: 'error' });
    }
  }

  return (
    <section className="ui-stack ui-stack--sm" aria-labelledby="sec-devices">
      <h2 id="sec-devices" ref={headRef} tabIndex={-1}>อุปกรณ์ที่เปิดการแจ้งเตือนไว้</h2>
      <Card>
        {res.loading ? (
          <div aria-busy="true">{showSkeleton ? <Skeleton count={2} minHeight="44px" /> : null}</div>
        ) : res.error && !res.data ? (
          <LoadErrorPanel title="โหลดรายการอุปกรณ์ไม่สำเร็จ" onRetry={() => void res.reload()} testId="devices-error" />
        ) : !res.data || res.data.devices.length === 0 ? (
          <EmptyState title="ยังไม่มีอุปกรณ์ที่เปิดการแจ้งเตือน" icon="bell" />
        ) : (
          <ul className="ui-list" data-testid="device-list">
            {res.data.devices.map((d) => {
              const name = d.uaLabel ?? 'อุปกรณ์ไม่ทราบชื่อ';
              return (
                <li key={d.subscriptionId} className="notif-device">
                  <span>
                    <span className="u-strong">{name}{d.isThisDevice ? ' (อุปกรณ์นี้)' : ''}</span>
                    <span className="u-small u-muted"> · เปิดเมื่อ {formatDayMonthYear(dateOfIso(d.createdAt))}</span>
                    {d.failureCount > 0 ? <span className="u-small u-muted"> · ส่งไม่สำเร็จ {d.failureCount} ครั้ง</span> : null}
                  </span>
                  <Button
                    variant="tertiary-danger"
                    aria-label={`เลิกใช้ ${name}`}
                    loading={removing === d.subscriptionId}
                    loadingLabel="กำลังเลิกใช้…"
                    disabledReason={d.isThisDevice ? null : 'เลิกใช้ได้จากเครื่องนั้นเท่านั้น'}
                    data-testid={`device-remove-${d.subscriptionId}`}
                    onClick={() => void remove(d)}
                  >
                    เลิกใช้
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </section>
  );
}
