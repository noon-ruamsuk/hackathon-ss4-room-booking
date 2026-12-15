// Shared picker wiring for /book (WEB), /staff/bookings/new and reschedule (STAFF).
// Loads the schedule for the selected date, derives chips with the domain rules at serverNow, and keeps the
// duration valid: when a new start makes the chosen duration impossible it picks the longest one that still
// fits and announces "ปรับระยะเวลาเป็น … เพราะ …" (docs/ux-flows.md §2.2 step 4).
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Channel, LocalDate, LocalTime, ScheduleSnapshot } from '../../../domain/index.ts';
import { useDelayedSkeleton } from '../../../ui/index.ts';
import type { ApiResult } from '../../../web/api-client/index.ts';
import { adjustDuration, availableCounts, durationChips, startChips, type DurationChip, type StartChip } from '../../../web/booking/slot-model.ts';
import { formatDuration } from '../../../web/format.ts';
import { useResource, type Resource } from '../../../web/state/resource.ts';

export interface PickerValue {
  date: LocalDate;
  roomId: string | null;
  start: LocalTime | null;
  duration: number | null;
}

export interface PickerModel<T extends { serverNow: string; schedule: ScheduleSnapshot }> {
  resource: Resource<T>;
  schedule: ScheduleSnapshot | null;
  serverNow: string | null;
  starts: StartChip[] | null;
  durations: DurationChip[] | null;
  counts: Record<string, number> | null;
  showSkeleton: boolean;
  /** Text for the page's single polite live region. */
  announcement: string;
  /** The selection is complete and every part is still available. */
  complete: boolean;
  end: LocalTime | null;
}

export function usePicker<T extends { serverNow: string; schedule: ScheduleSnapshot }>(
  value: PickerValue,
  onChange: (patch: Partial<PickerValue>) => void,
  load: (date: LocalDate) => Promise<ApiResult<T>>,
  opts: { channel: Channel; ignoreBookingId?: number | undefined; closedLabel?: string | undefined; pollMs?: number | undefined },
): PickerModel<T> {
  const resource = useResource<T>(`schedule:${value.date}`, () => load(value.date), opts.pollMs ? { pollMs: opts.pollMs, refetchOnFocus: true } : { refetchOnFocus: true });
  const schedule = resource.data?.schedule ?? null;
  const serverNow = resource.data?.serverNow ?? null;
  const showSkeleton = useDelayedSkeleton(resource.loading);
  const pickerOpts = useMemo(() => ({ channel: opts.channel, ignoreBookingId: opts.ignoreBookingId }), [opts.channel, opts.ignoreBookingId]);
  const [announcement, setAnnouncement] = useState('');

  const counts = useMemo(() => (schedule && serverNow ? availableCounts(schedule, serverNow, pickerOpts) : null), [schedule, serverNow, pickerOpts]);
  const starts = useMemo(
    () => (schedule && serverNow && value.roomId ? startChips(schedule, value.roomId, serverNow, pickerOpts, opts.closedLabel) : null),
    [schedule, serverNow, value.roomId, pickerOpts, opts.closedLabel],
  );
  const startOk = !!starts && !!value.start && starts.some((c) => c.start === value.start && c.available);
  const durations = useMemo(
    () => (schedule && serverNow && value.roomId && value.start && startOk ? durationChips(schedule, value.roomId, value.start, serverNow, pickerOpts) : null),
    [schedule, serverNow, value.roomId, value.start, startOk, pickerOpts],
  );

  // Keep the duration valid for the chosen start (default 1 ชม.).
  const lastStart = useRef(value.start);
  useEffect(() => {
    if (!durations) return;
    const wanted = value.duration ?? 60;
    const next = adjustDuration(durations, wanted);
    if (next !== value.duration) {
      onChange({ duration: next });
      if (value.duration !== null && next !== null && lastStart.current !== null) {
        const old = durations.find((d) => d.minutes === value.duration);
        setAnnouncement(`ปรับระยะเวลาเป็น ${formatDuration(next)} เพราะ ${formatDuration(value.duration)} ${old?.short ?? 'เลือกไม่ได้'}`);
      }
    }
    lastStart.current = value.start;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to new chip sets only
  }, [durations]);

  // Announce how many start times a room has (disabled radios are skipped by screen readers).
  useEffect(() => {
    if (!counts || !value.roomId || !schedule) return;
    const room = schedule.rooms.find((r) => r.roomId === value.roomId);
    if (room) setAnnouncement(`${room.displayName} เริ่มจองได้ ${counts[value.roomId] ?? 0} ช่วงเวลา`);
  }, [counts, value.roomId, schedule]);

  const durOk = !!durations && value.duration !== null && durations.some((d) => d.minutes === value.duration && d.available);
  const end = durOk ? durations?.find((d) => d.minutes === value.duration)?.end ?? null : null;
  return {
    resource, schedule, serverNow, starts, durations, counts, showSkeleton, announcement,
    complete: startOk && durOk, end,
  };
}
