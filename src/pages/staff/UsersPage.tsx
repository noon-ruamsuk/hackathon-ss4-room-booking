// /staff/users (OWNER; the shell shows the owner-only page to STAFF). ux-flows §2.4 "บัญชีพนักงาน".
import { useState } from 'react';
import type { StaffUserView } from '../../contracts/api-types.ts';
import { Badge, Button, Card, EmptyState, LoadErrorPanel, PageTitle, Skeleton, useDelayedSkeleton, useToast } from '../../ui/index.ts';
import { staffApi } from '../../web/api-client/index.ts';
import { ROLE_LABEL, reasonText } from '../../web/copy/messages.th.ts';
import { useResource } from '../../web/state/resource.ts';
import { Link } from '../../web/router.tsx';
import { useSession } from '../../web/state/session.tsx';
import { CreateUserDialog, EditUserDialog, type EditMode } from './admin/UserDialogs.tsx';
import './admin/admin.css';

function sortUsers(list: readonly StaffUserView[]): StaffUserView[] {
  return [...list].sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.displayName.localeCompare(b.displayName, 'th'));
}

export default function UsersPage() {
  const { user: me } = useSession();
  const toast = useToast();
  const res = useResource('users', staffApi.users);
  const showSkeleton = useDelayedSkeleton(res.loading);
  const [creating, setCreating] = useState(false);
  const [edit, setEdit] = useState<EditMode | null>(null);
  const [reactivating, setReactivating] = useState<string | null>(null);

  function replace(u: StaffUserView) {
    res.setData((d) => (d ? { ...d, users: d.users.some((x) => x.staffId === u.staffId) ? d.users.map((x) => (x.staffId === u.staffId ? u : x)) : [...d.users, u] } : d));
  }

  async function reactivate(u: StaffUserView) {
    setReactivating(u.staffId);
    const r = await staffApi.updateUser(u.staffId, { isActive: true });
    setReactivating(null);
    if (!r.ok) {
      toast({ text: r.error.code === 'FORBIDDEN' ? 'ทำรายการนี้ได้เฉพาะเจ้าของร้าน' : reasonText(r.error.code, {}, 'staff'), tone: 'error' });
      return;
    }
    replace(r.data.user);
    toast({ text: `เปิดใช้งานบัญชี ${r.data.user.displayName} แล้ว` });
  }

  const users = res.data ? sortUsers(res.data.users) : [];
  const onlyOwner = users.every((u) => u.role === 'OWNER');
  const addButton = <Button variant="primary" icon="plus" onClick={() => setCreating(true)} data-testid="add-user">เพิ่มบัญชีพนักงาน</Button>;

  return (
    <div className="ui-stack ui-stack--lg" data-testid="users-page">
      <div className="ui-row ui-row--between">
        <PageTitle>บัญชีพนักงาน</PageTitle>
        {res.data && !onlyOwner ? addButton : null}
      </div>
      <Card>
        {res.loading ? (
          <div aria-busy="true">{showSkeleton ? <Skeleton count={3} minHeight="48px" /> : null}<p className="u-sr" role="status">กำลังโหลดรายชื่อ…</p></div>
        ) : res.error && !res.data ? (
          <LoadErrorPanel title="โหลดรายชื่อไม่สำเร็จ" onRetry={() => void res.reload()} retrying={res.refreshing} testId="users-error" />
        ) : (
          <div className="ui-stack">
            {onlyOwner ? <EmptyState title="ยังไม่มีบัญชีพนักงาน" icon="users" action={addButton} /> : null}
            <table className="ui-table admin-users" data-testid="users-table">
              <caption className="u-sr">รายชื่อบัญชี เรียงตามชื่อ บัญชีที่ปิดใช้งานอยู่ท้าย</caption>
              <thead>
                <tr>
                  <th scope="col">ชื่อที่แสดง</th>
                  <th scope="col">ชื่อผู้ใช้</th>
                  <th scope="col">บทบาท</th>
                  <th scope="col">สถานะ</th>
                  <th scope="col"><span className="u-sr">การจัดการ</span></th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => {
                  const self = u.staffId === me?.staffId;
                  return (
                    <tr key={u.staffId} data-testid={`user-row-${u.username}`}>
                      <td className="u-strong u-wrap-any">{u.displayName}{self ? ' (คุณ)' : ''}</td>
                      <td className="u-code u-wrap-any">{u.username}</td>
                      <td>{ROLE_LABEL[u.role] ?? u.role}</td>
                      <td>
                        {u.isActive
                          ? <Badge tone="success" icon="checkCircle">ใช้งาน</Badge>
                          : <Badge tone="neutral" icon="ban">ปิดใช้งาน</Badge>}
                      </td>
                      <td>
                        <div className="admin-actions">
                          <Button variant="secondary" aria-label={`แก้ชื่อ ${u.displayName}`} onClick={() => setEdit({ kind: 'rename', user: u })} data-testid={`user-rename-${u.username}`}>แก้ชื่อ</Button>
                          {self ? (
                            <Link to="/staff/password" className="ui-btn ui-btn--secondary" data-testid={`user-own-password-${u.username}`}>เปลี่ยนรหัสผ่านของคุณ</Link>
                          ) : (
                            <Button variant="secondary" icon="key" aria-label={`ตั้งรหัสชั่วคราวใหม่ให้ ${u.displayName}`} onClick={() => setEdit({ kind: 'password', user: u })} data-testid={`user-reset-${u.username}`}>ตั้งรหัสชั่วคราวใหม่</Button>
                          )}
                          {u.isActive ? (
                            <Button
                              variant="tertiary-danger"
                              aria-label={`ปิดใช้งาน ${u.displayName}`}
                              disabledReason={self ? 'ปิดบัญชีของตัวเองไม่ได้' : null}
                              onClick={() => setEdit({ kind: 'deactivate', user: u })}
                              data-testid={`user-deactivate-${u.username}`}
                            >
                              ปิดใช้งาน
                            </Button>
                          ) : (
                            <Button
                              variant="tertiary"
                              aria-label={`เปิดใช้งาน ${u.displayName}`}
                              loading={reactivating === u.staffId}
                              loadingLabel="กำลังบันทึก…"
                              onClick={() => void reactivate(u)}
                              data-testid={`user-activate-${u.username}`}
                            >
                              เปิดใช้งาน
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <CreateUserDialog open={creating} onClose={() => setCreating(false)} onCreated={(u) => { replace(u); setCreating(false); }} />
      <EditUserDialog mode={edit} onClose={() => setEdit(null)} onSaved={(u) => { replace(u); setEdit(null); }} />
    </div>
  );
}
