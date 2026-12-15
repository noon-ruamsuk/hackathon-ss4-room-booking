// PHASE 1 PLACEHOLDER (owner: web). Shows that domain code is importable from the web bundle.
import { BOOKING_RULES } from '../domain/config.ts';

export function App() {
  return (
    <main>
      <h1>จองห้องประชุม</h1>
      <p>
        เปิด {BOOKING_RULES.openTime}–{BOOKING_RULES.closeTime} น. (กำลังพัฒนา)
      </p>
    </main>
  );
}
