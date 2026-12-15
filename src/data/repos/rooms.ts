import type { Room } from '../../domain/types.ts';

type RoomRow = { room_id: string; display_name: string; capacity: number | null; sort_order: number };

export function listRooms(sql: SqlStorage): Room[] {
  return sql.exec<RoomRow>('SELECT * FROM rooms ORDER BY sort_order').toArray()
    .map((r) => ({ roomId: r.room_id, displayName: r.display_name, capacity: r.capacity, sortOrder: r.sort_order }));
}
