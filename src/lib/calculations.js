/**
 * BPO Budget Calculations
 *
 * PartnerHero contract terms (configurable per vendor):
 * - Worked Hour Rate = Monthly Service Fee / divisor (default 159)
 * - Holiday rate = 2x Worked Hour Rate
 * - Overtime rate = 1.5x Worked Hour Rate
 * - After-hours rate = 1.5x (except Philippines-based)
 */

export function calculateWorkedHourRate(monthlyRate, divisor = 159) {
  if (!monthlyRate || !divisor) return 0;
  return monthlyRate / divisor;
}

export function calculateHolidayCostPerAgent(workedHourRate, multiplier = 2.0, hoursPerDay = 8) {
  return workedHourRate * multiplier * hoursPerDay;
}

export function calculateOTCost(workedHourRate, otMultiplier = 1.5, otHours = 0) {
  return workedHourRate * otMultiplier * otHours;
}

export function calculateMonthlyHolidayCosts(vendor, holidays) {
  const whr = calculateWorkedHourRate(vendor.monthly_rate_per_head, vendor.worked_hour_divisor);
  let total = 0;
  const breakdown = holidays.map(h => {
    const costPerAgent = calculateHolidayCostPerAgent(whr, vendor.holiday_multiplier);
    const cost = costPerAgent * (h.agents_required || 0);
    total += cost;
    return { ...h, cost_per_agent: costPerAgent, estimated_cost: cost };
  });
  return { breakdown, total, worked_hour_rate: whr };
}

export function calculateVariance(forecast, actual) {
  if (forecast == null || actual == null) return { amount: 0, percentage: 0, status: 'on-track' };
  const amount = forecast - actual;
  const percentage = forecast > 0 ? (amount / forecast) * 100 : 0;
  let status = 'on-track';
  if (amount < 0) status = 'over';
  else if (amount > forecast * 0.05) status = 'under';
  return { amount, percentage, status };
}

export function calculateMonthlyBudget(headcount, ratePerHead) {
  return (headcount || 0) * (ratePerHead || 0);
}
