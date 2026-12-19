import test from 'node:test';
import assert from 'node:assert/strict';
import { kstToday, weekdayKo, addDays, diffDays, formatKoDate, ddayLabel, isValidIsoDate, todayLabel } from '../lib/time.js';

test('kstToday respects Asia/Seoul across the UTC date boundary', () => {
  // 2026-12-19 15:30 UTC = 2026-12-20 00:30 KST
  assert.equal(kstToday(new Date('2026-12-19T15:30:00Z')), '2026-12-20');
  // 2026-12-19 14:30 UTC = 2026-12-19 23:30 KST
  assert.equal(kstToday(new Date('2026-12-19T14:30:00Z')), '2026-12-19');
});

test('weekday and Korean date formatting', () => {
  assert.equal(weekdayKo('2026-12-19'), '토');
  assert.equal(weekdayKo('2026-12-20'), '일');
  assert.equal(formatKoDate('2026-12-20'), '12월 20일 (일)');
  assert.equal(todayLabel(new Date('2026-12-19T03:00:00Z')), '2026-12-19 (토)');
});

test('addDays / diffDays / ddayLabel', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(diffDays('2026-12-19', '2026-12-22'), 3);
  assert.equal(ddayLabel('2026-12-19', '2026-12-19'), '오늘');
  assert.equal(ddayLabel('2026-12-22', '2026-12-19'), 'D-3');
  assert.equal(ddayLabel('2026-12-17', '2026-12-19'), '2일 지남');
  assert.equal(ddayLabel('bad-date', '2026-12-19'), null);
});

test('isValidIsoDate rejects impossible dates', () => {
  assert.equal(isValidIsoDate('2026-12-19'), true);
  assert.equal(isValidIsoDate('2026-02-30'), false);
  assert.equal(isValidIsoDate('2026-13-01'), false);
  assert.equal(isValidIsoDate('2026-1-1'), false);
  assert.equal(isValidIsoDate(null), false);
});
