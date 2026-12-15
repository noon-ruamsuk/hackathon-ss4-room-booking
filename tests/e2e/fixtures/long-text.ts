// Long-text fixture from docs/ux-guidelines.md §10 (limits from domain-contract: name 100, LINE 100, notes 500,
// staff display name 60). Length is counted in UTF-16 code units, the same as String.length.
const fit = (seed: string, n: number) => seed.repeat(Math.ceil(n / seed.length)).slice(0, n);

export const LONG = {
  nameLatinNoSpace: fit('W', 100), // widest glyph, no space
  nameThaiNoSpace: fit('บริษัทเทคโนโลยีสารสนเทศและการสื่อสารแห่งประเทศไทยจำกัดมหาชนสำนักงานใหญ่กรุงเทพมหานคร', 100),
  nameStackedMarks: fit('กิ่งก้านผู้ญี่ปุ่นปิ๊ปุ๊', 100), // stacked vowels and tone marks
  nameMixed: fit('คุณสมชาย ใจดี Somchai Jaidee ', 100),
  lineId: fit('line.id_', 100),
  notes: fit('ขอปลั๊กพ่วง 3 ตัวและไวท์บอร์ด\nลิงก์เอกสาร https://example.com/' + 'a'.repeat(120) + '\n', 500),
  staffDisplayName: fit('คุณสมศักดิ์ศรีสวัสดิ์วัฒนาพงษ์ไพบูลย์เจริญรุ่งเรือง', 60),
  queueCount: [0, 9, 99, 100, 1000],
} as const;
