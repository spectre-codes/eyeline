// Two-proportion A/B sample size (two-sided α, power 1−β):
//   n = (z₁₋α/₂·√(2p̄(1−p̄)) + z₁₋β·√(p₁(1−p₁)+p₂(1−p₂)))² / (p₂−p₁)²,  p₂ = p₁(1+MDE), p̄ = (p₁+p₂)/2
//   days = ⌈2n / daily⌉   (both arms share the daily traffic)

/** Inverse standard normal CDF (Acklam's rational approximation, |rel err| < 1.2e-9). */
export function normInv(p:number): number {
  if (!(p > 0 && p < 1)) throw new RangeError('p must be in (0, 1)');
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - pl) return -normInv(1 - p);
  const q = p - 0.5, r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

export type AbPlan = { baseline:number; mde:number; daily:number; nPerArm:number; days:number };

/**
 * @param baseline p₁ as a fraction (0.03 = 3%)
 * @param mde relative minimum detectable effect (0.2 = +20%)
 * @param daily total daily visitors entering the test
 */
export function sampleSize(baseline:number, mde:number, daily:number, alpha = 0.05, power = 0.8): AbPlan {
  if (!(baseline > 0 && baseline < 1)) throw new RangeError('baseline must be in (0, 1)');
  if (!(mde > 0)) throw new RangeError('mde must be > 0');
  const p1 = baseline;
  const p2 = Math.min(0.999999, p1 * (1 + mde));
  const pbar = (p1 + p2) / 2;
  const za = normInv(1 - alpha / 2);
  const zb = normInv(power);
  const num = za * Math.sqrt(2 * pbar * (1 - pbar)) + zb * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2));
  const nPerArm = Math.ceil((num * num) / ((p2 - p1) * (p2 - p1)));
  const days = daily > 0 ? Math.ceil((2 * nPerArm) / daily) : Infinity;
  return { baseline, mde, daily, nPerArm, days };
}
