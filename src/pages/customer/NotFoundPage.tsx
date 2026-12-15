// 404 for any unknown path.
import { EmptyState, PageTitle } from '../../ui/index.ts';
import { Link } from '../../web/router.tsx';

export default function NotFoundPage() {
  return (
    <>
      <PageTitle>ไม่พบหน้านี้</PageTitle>
      <EmptyState title="ลิงก์นี้ไม่ถูกต้องหรือไม่มีแล้ว" action={<Link to="/book" className="ui-btn ui-btn--primary" data-testid="go-book">ไปหน้าจองห้อง</Link>}>
        ตรวจที่อยู่อีกครั้ง หรือเริ่มจองห้องจากหน้าแรก
      </EmptyState>
    </>
  );
}
