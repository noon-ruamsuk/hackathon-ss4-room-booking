// Badge + the single status presentation registry (docs/ux-flows.md §2.0, §2.6).
// Every screen reads labels/icons/tones from STATUS_PRESENTATION; no screen hard-codes a status colour or label.
import type { ReactNode } from 'react';
import type { BookingStatusView } from '../contracts/api-types.ts';
import { Icon, type IconName } from './Icon.tsx';

export type BadgeTone =
  | 'unconfirmed' | 'confirmed' | 'checked-in' | 'pending-approval' | 'approved' | 'short-notice'
  | 'no-show-eligible' | 'cancelled' | 'released' | 'closed-day' | 'warning' | 'neutral' | 'success' | 'info';

export function Badge({ tone = 'neutral', icon, dashed, strike, children, testId }: {
  tone?: BadgeTone | undefined; icon?: IconName | undefined; dashed?: boolean | undefined; strike?: boolean | undefined; children: ReactNode; testId?: string | undefined;
}) {
  return (
    <span
      className={`ui-badge${dashed ? ' ui-badge--dashed' : ''}${strike ? ' ui-badge--strike' : ''}`}
      data-tone={tone}
      data-testid={testId}
    >
      {icon ? <Icon name={icon} size={16} /> : null}
      <span className="ui-badge__label">{children}</span>
    </span>
  );
}

export type StatusKey =
  | 'UNCONFIRMED' | 'CONFIRMED' | 'CHECKED_IN' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED'
  | 'SHORT_NOTICE' | 'NO_SHOW_ELIGIBLE' | 'CANCELLED' | 'RELEASED_NO_SHOW' | 'CLOSED_DAY' | 'HELD_AWAITING_CALL';

export interface StatusPresentation {
  label: string;
  icon: IconName;
  tone: BadgeTone;
  dashed?: boolean;
  strike?: boolean;
}

export const STATUS_PRESENTATION: Readonly<Record<StatusKey, StatusPresentation>> = {
  UNCONFIRMED: { label: 'ยังไม่ยืนยัน', icon: 'phone', tone: 'unconfirmed', dashed: true },
  HELD_AWAITING_CALL: { label: 'กันห้องไว้แล้ว · รอยืนยันทางโทรศัพท์', icon: 'phone', tone: 'unconfirmed', dashed: true },
  CONFIRMED: { label: 'ยืนยันแล้ว', icon: 'checkCircle', tone: 'confirmed' },
  CHECKED_IN: { label: 'มาถึงแล้ว', icon: 'door', tone: 'checked-in' },
  PENDING_APPROVAL: { label: 'รออนุมัติ', icon: 'hourglass', tone: 'pending-approval', dashed: true },
  APPROVED: { label: 'อนุมัติแล้ว', icon: 'checkCircle', tone: 'approved' },
  REJECTED: { label: 'ไม่อนุมัติ', icon: 'ban', tone: 'cancelled', strike: true },
  SHORT_NOTICE: { label: 'กระชั้นชิด', icon: 'alarm', tone: 'short-notice' },
  NO_SHOW_ELIGIBLE: { label: 'เกินเวลา · ปล่อยห้องได้', icon: 'warning', tone: 'no-show-eligible' },
  CANCELLED: { label: 'ยกเลิกแล้ว', icon: 'ban', tone: 'cancelled', strike: true },
  RELEASED_NO_SHOW: { label: 'ปล่อยห้องแล้ว (ไม่มาตามนัด)', icon: 'ban', tone: 'released', strike: true },
  CLOSED_DAY: { label: 'วันปิด · ต้องติดต่อลูกค้า', icon: 'calendarX', tone: 'closed-day' },
};

export function StatusBadge({ status, label, testId }: { status: StatusKey; label?: string | undefined; testId?: string | undefined }) {
  const p = STATUS_PRESENTATION[status];
  return (
    <Badge tone={p.tone} icon={p.icon} dashed={p.dashed} strike={p.strike} testId={testId}>
      {label ?? p.label}
    </Badge>
  );
}

/**
 * The one headline status of a booking (staff list, board, queue). Order: terminal lifecycle first,
 * then approval, arrival, confirmation. Extra flags (short notice, no-show) are separate badges.
 */
export function primaryStatusOf(s: Pick<BookingStatusView, 'lifecycle' | 'approval' | 'confirmation' | 'arrival'>): StatusKey {
  if (s.lifecycle === 'CANCELLED') return s.approval === 'REJECTED' ? 'REJECTED' : 'CANCELLED';
  if (s.lifecycle === 'RELEASED_NO_SHOW') return 'RELEASED_NO_SHOW';
  if (s.approval === 'PENDING') return 'PENDING_APPROVAL';
  if (s.arrival === 'CHECKED_IN') return 'CHECKED_IN';
  if (s.confirmation === 'CONFIRMED') return 'CONFIRMED';
  return 'UNCONFIRMED';
}

/** Customer-facing status on /book/done and /status (docs/ux-flows.md §2.2 table). */
export function customerStatusOf(s: { lifecycle: BookingStatusView['lifecycle']; confirmation: BookingStatusView['confirmation']; arrival?: BookingStatusView['arrival']; approval?: BookingStatusView['approval'] }): StatusKey {
  if (s.lifecycle === 'CANCELLED') return 'CANCELLED';
  if (s.lifecycle === 'RELEASED_NO_SHOW') return 'RELEASED_NO_SHOW';
  if (s.approval === 'PENDING') return 'PENDING_APPROVAL';
  if (s.arrival === 'CHECKED_IN') return 'CHECKED_IN';
  if (s.confirmation === 'CONFIRMED') return 'CONFIRMED';
  return 'HELD_AWAITING_CALL';
}
