// Route table (docs/ux-flows.md §2.1). Data only: the App renders whatever matches.
// `area` picks the shell; `ownerOnly` shows the owner-only page for STAFF; `bare` = staff page without the nav header.
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

export interface RouteDef {
  pattern: string;
  title: string;
  area: 'customer' | 'staff';
  ownerOnly?: boolean;
  /** Staff pages reachable without a session (login). */
  public?: boolean;
  /** Staff page shown without the nav header (login, forced password change). */
  bare?: boolean;
  component: LazyExoticComponent<ComponentType>;
  /** Routes in one group share a mounted page (e.g. board + its detail drawer): no remount, no h1 focus move. */
  group?: string;
}

export const ROUTES: readonly RouteDef[] = [
  { pattern: '/book', title: 'เลือกห้องและเวลา', area: 'customer', component: lazy(() => import('../pages/customer/BookPage.tsx')) },
  { pattern: '/book/details', title: 'กรอกข้อมูลผู้จอง', area: 'customer', component: lazy(() => import('../pages/customer/DetailsPage.tsx')) },
  { pattern: '/book/done/:ref', title: 'ผลการจอง', area: 'customer', component: lazy(() => import('../pages/customer/DonePage.tsx')) },
  { pattern: '/status', title: 'ตรวจสถานะการจอง', area: 'customer', component: lazy(() => import('../pages/customer/StatusPage.tsx')) },

  { pattern: '/staff/login', title: 'เข้าสู่ระบบร้าน', area: 'staff', public: true, bare: true, component: lazy(() => import('../pages/staff/LoginPage.tsx')) },
  { pattern: '/staff/password', title: 'ตั้งรหัสผ่านใหม่', area: 'staff', bare: true, component: lazy(() => import('../pages/staff/PasswordPage.tsx')) },
  { pattern: '/staff', title: 'ตารางห้อง', area: 'staff', group: 'board', component: lazy(() => import('../pages/staff/BoardPage.tsx')) },
  { pattern: '/staff/queues', title: 'งานรอติดตาม', area: 'staff', component: lazy(() => import('../pages/staff/QueuesPage.tsx')) },
  { pattern: '/staff/bookings/new', title: 'เพิ่มการจอง', area: 'staff', component: lazy(() => import('../pages/staff/NewBookingPage.tsx')) },
  { pattern: '/staff/bookings/:id', title: 'รายละเอียดการจอง', area: 'staff', group: 'board', component: lazy(() => import('../pages/staff/BoardPage.tsx')) },
  { pattern: '/staff/bookings/:id/reschedule', title: 'เลื่อนหรือเปลี่ยนห้อง', area: 'staff', component: lazy(() => import('../pages/staff/ReschedulePage.tsx')) },
  { pattern: '/staff/closed-dates', title: 'วันปิดร้าน', area: 'staff', component: lazy(() => import('../pages/staff/ClosedDatesPage.tsx')) },
  { pattern: '/staff/users', title: 'บัญชีพนักงาน', area: 'staff', ownerOnly: true, component: lazy(() => import('../pages/staff/UsersPage.tsx')) },
];

export const STAFF_NOT_FOUND_ROUTE: RouteDef = {
  pattern: '/staff/*', title: 'ไม่พบหน้านี้', area: 'staff', component: lazy(() => import('../pages/staff/StaffNotFoundPage.tsx')),
};

export const NOT_FOUND_ROUTE: RouteDef = {
  pattern: '*', title: 'ไม่พบหน้านี้', area: 'customer', component: lazy(() => import('../pages/customer/NotFoundPage.tsx')),
};
