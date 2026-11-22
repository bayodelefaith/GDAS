import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { addBusinessDays, BUSINESS_TZ, businessDate } from '../dates';

/** Pure messaging rules (docs/05 §20). No I/O, so each rule has a unit test. */

const HM = /^([01]\d|2[0-3]):([0-5]\d)$/;

function minutesOf(hm: string): number {
  const m = HM.exec(hm);
  if (!m) throw new RangeError(`Expected a time as HH:mm, got "${hm}"`);
  return Number(m[1]) * 60 + Number(m[2]);
}

/**
 * Customer SMS is only sent between `start` and `end` Lagos time (settings `notifications.quietHoursStart` and
 * `quietHoursEnd`, default 07:00 and 20:00). Inside the window it is sent now; outside it waits for the next `start`.
 * `start` is inside the window, `end` is not. An end that is not after the start means there are no quiet hours.
 */
export function nextAllowedSendTime(now: Date, start = '07:00', end = '20:00'): Date {
  const startMin = minutesOf(start);
  const endMin = minutesOf(end);
  if (endMin <= startMin) return now;

  const [h, m, s] = formatInTimeZone(now, BUSINESS_TZ, 'HH:mm:ss').split(':').map(Number) as [
    number,
    number,
    number,
  ];
  const local = h * 60 + m + s / 60;
  if (local >= startMin && local < endMin) return now;

  const today = businessDate(now);
  const day = local >= endMin ? addBusinessDays(today, 1) : today;
  return fromZonedTime(`${day}T${start}:00`, BUSINESS_TZ);
}
