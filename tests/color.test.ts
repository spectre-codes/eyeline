import { describe, expect, it } from 'vitest';
import { adjustForContrast, contrastRatio, deltaE2000, labToRgb, parseColor, rgbToLab, type Lab } from '@/lib/engine/color';

describe('WCAG contrast', () => {
  it('#000 on #fff = 21', () => {
    expect(contrastRatio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 6);
  });
  it('#777 on #fff ≈ 4.48 and fails AA (4.5)', () => {
    const r = contrastRatio(parseColor('#777')!, parseColor('#fff')!);
    expect(r).toBeCloseTo(4.48, 2);
    expect(r < 4.5).toBe(true);
  });
  it('adjustForContrast reaches the target', () => {
    const fixed = adjustForContrast([150, 150, 150], [255, 255, 255], 4.5)!;
    expect(contrastRatio(fixed, [255, 255, 255])).toBeGreaterThanOrEqual(4.5);
  });
  it('parses rgb()/rgba()/hex and treats transparent as null', () => {
    expect(parseColor('rgb(255, 0, 10)')).toEqual([255, 0, 10]);
    expect(parseColor('rgba(0, 0, 0, 0)')).toBeNull();
    expect(parseColor('#0a0b0c')).toEqual([10, 11, 12]);
    expect(parseColor('transparent')).toBeNull();
  });
});

describe('CIEDE2000 (Sharma, Wu & Dalal 2005, first 5 pairs)', () => {
  const pairs:[Lab, Lab, number][] = [
    [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
    [[50, 3.1571, -77.2803], [50, 0, -82.7485], 2.8615],
    [[50, 2.8361, -74.02], [50, 0, -82.7485], 3.4412],
    [[50, -1.3802, -84.2814], [50, 0, -82.7485], 1.0],
    [[50, -1.1848, -84.8006], [50, 0, -82.7485], 1.0],
  ];
  pairs.forEach(([a, b, expected], i) => {
    it(`pair ${i + 1} = ${expected}`, () => {
      expect(Math.abs(deltaE2000(a, b) - expected)).toBeLessThanOrEqual(1e-3);
      expect(Math.abs(deltaE2000(b, a) - expected)).toBeLessThanOrEqual(1e-3);
    });
  });
  it('sRGB → Lab → sRGB round trip', () => {
    for (const c of [[12, 200, 99], [255, 255, 255], [0, 0, 0], [200, 30, 40]] as const) {
      expect(labToRgb(rgbToLab([...c]))).toEqual([...c]);
    }
  });
});
