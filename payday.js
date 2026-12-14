// Payroll due: every other Tuesday. The Tuesday is tied to the time clock's pay periods (Time Clock →
// settings): a 2-week pay period runs Monday to Sunday, and payroll is sent the Tuesday right after it ends,
// 15 days after the period starts (period Mon Dec 7 – Sun Dec 20 → payroll sent Tue Dec 22).
// If the period isn't known yet, the first known payday (Dec 8, 2026) is used.
// Returns 'today', 'tomorrow' or ''.
export function payrollDue(todayKey, periodFrom){
  const day = k => Date.parse(k + 'T12:00:00Z') / 86400000;
  const anchor = /^\d{4}-\d{2}-\d{2}$/.test(periodFrom || '') ? day(periodFrom) + 15 : day('2026-12-08');
  const n = Math.round(day(todayKey) - anchor), m = ((n % 14) + 14) % 14;
  return m === 0 ? 'today' : m === 13 ? 'tomorrow' : '';
}
// END
