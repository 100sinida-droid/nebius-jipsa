// Date helpers that always work in Korea Standard Time (Asia/Seoul), independent of server TZ.

const KST = 'Asia/Seoul';
const WEEKDAYS_KO = ['일', '월', '화', '수', '목', '금', '토'];

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** Calendar date (YYYY-MM-DD) in Asia/Seoul for a given instant. */
export function kstToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: KST,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function isValidIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function isoToUtcMs(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** Weekday index (0 = Sunday) of a YYYY-MM-DD calendar date. */
export function weekdayIndex(iso) {
  return new Date(isoToUtcMs(iso)).getUTCDay();
}

export function weekdayKo(iso) {
  return WEEKDAYS_KO[weekdayIndex(iso)];
}

/** Add (or subtract) whole days to a YYYY-MM-DD calendar date. */
export function addDays(iso, days) {
  const dt = new Date(isoToUtcMs(iso) + days * 86_400_000);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

/** Whole-day difference: how many days from `fromIso` to `toIso`. */
export function diffDays(fromIso, toIso) {
  return Math.round((isoToUtcMs(toIso) - isoToUtcMs(fromIso)) / 86_400_000);
}

/** e.g. "12월 20일 (일)" */
export function formatKoDate(iso) {
  if (!isValidIsoDate(iso)) return '';
  const [, m, d] = iso.split('-').map(Number);
  return `${m}월 ${d}일 (${weekdayKo(iso)})`;
}

/** D-day label relative to today: "오늘", "D-3", "2일 지남" */
export function ddayLabel(dateIso, todayIso) {
  if (!isValidIsoDate(dateIso)) return null;
  const delta = diffDays(todayIso, dateIso);
  if (delta === 0) return '오늘';
  if (delta > 0) return `D-${delta}`;
  return `${-delta}일 지남`;
}

/** e.g. "2026-12-19 (토)" */
export function todayLabel(now = new Date()) {
  const iso = kstToday(now);
  return `${iso} (${weekdayKo(iso)})`;
}
