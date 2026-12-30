import { describe, expect, it } from 'vitest';
import type { GeoDrillHole } from '@geoagent/geo-shared/types';
import { exportCollarCsv, exportSurveyCsv } from '../csv';

const hole = (inclination: number) =>
  ({ holeId: 'S1', latitude: -33, longitude: -70, azimuth: 90, inclination, plannedDepth: 100 }) as GeoDrillHole;

describe('exportSurveyCsv', () => {
  it.each([0, -60, -90])('conserva la inclinación %d', (inclination) => {
    expect(exportSurveyCsv([hole(inclination)]).split('\r\n').slice(1)).toEqual([
      `S1,0,90,${inclination}`,
      `S1,100,90,${inclination}`,
    ]);
    expect(exportCollarCsv([hole(inclination)]).split('\r\n')[1]).toContain(`,90,${inclination},`);
  });
});
