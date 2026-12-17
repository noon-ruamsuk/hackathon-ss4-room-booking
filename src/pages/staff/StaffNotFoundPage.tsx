// 404 for an unknown /staff/* path: stays in the staff shell so the menu is still there.
import { EmptyState, PageTitle } from '../../ui/index.ts';
import { Link } from '../../web/router.tsx';

export default function StaffNotFoundPage() {
  return (
    <>
      <PageTitle>ไม่พบหน้านี้</PageTitle>
      <EmptyState title="ลิงก์นี้ไม่ถูกต้องหรือไม่มีแล้ว" action={<Link to="/staff" className="ui-btn ui-btn--primary" data-testid="go-board">ไปหน้าตารางห้อง</Link>}>
        ตรวจที่อยู่อีกครั้ง หรือเลือกหน้าจากเมนู
      </EmptyState>
    </>
  );
}
