import { describe, expect, it } from 'vitest';
import { azimuthInclinationToVector, localCoords } from './utils';

const origin = { lat: -33, lng: -70 };

describe('el sondaje avanza hacia donde dice su azimut', () => {
  it.each([
    ['norte', 0, { latitude: -32.99, longitude: -70 }],
    ['este', 90, { latitude: -33, longitude: -69.99 }],
    ['sur', 180, { latitude: -33.01, longitude: -70 }],
    ['oeste', 270, { latitude: -33, longitude: -70.01 }],
  ])('%s', (_, azimuth, target) => {
    // Un punto al norte del collar y un sondaje hacia el norte deben coincidir.
    const toTarget = localCoords(target, origin).normalize();
    expect(azimuthInclinationToVector(azimuth, 0).dot(toTarget)).toBeCloseTo(1);
  });

  it('baja cuando la inclinación es negativa', () => {
    expect(azimuthInclinationToVector(0, -90).y).toBeCloseTo(-1);
  });
});
