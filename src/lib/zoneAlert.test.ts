import { describe, expect, test } from 'bun:test';
import { decideZoneAlerts } from './zoneAlert';
import type { SafetyZone } from '../types';

const zone = (riskLevel: SafetyZone['riskLevel'], threshold = 10): SafetyZone => ({
  id: 'z1',
  name: 'Zone test',
  riskLevel,
  latitude: 0,
  longitude: 0,
  radiusMeters: 100,
  dwellThresholdMinutes: threshold,
  enabled: true,
  createdAt: 0,
});

const NOW = 1_000_000_000;

describe('decideZoneAlerts', () => {
  test('zone de vigilance : aucune alerte, même après un long séjour', () => {
    const result = decideZoneAlerts({
      zones: [zone('CAUTION')],
      entered: { z1: NOW - 20 * 60 * 1000 },
      lastAlerts: {},
      position: { latitude: 0, longitude: 0 },
      now: NOW,
    });
    expect(result.alerts).toHaveLength(0);
    expect(result.entered.z1).toBeUndefined();
  });

  test('zone à haut risque, séjour trop court : aucune alerte', () => {
    const result = decideZoneAlerts({
      zones: [zone('HIGH_RISK', 10)],
      entered: { z1: NOW - 2 * 60 * 1000 },
      lastAlerts: {},
      position: { latitude: 0, longitude: 0 },
      now: NOW,
    });
    expect(result.alerts).toHaveLength(0);
    expect(result.entered.z1).toBe(NOW - 2 * 60 * 1000);
  });

  test('zone à haut risque, séjour suffisant : une alerte', () => {
    const result = decideZoneAlerts({
      zones: [zone('HIGH_RISK', 10)],
      entered: { z1: NOW - 15 * 60 * 1000 },
      lastAlerts: {},
      position: { latitude: 0, longitude: 0 },
      now: NOW,
    });
    expect(result.alerts).toHaveLength(1);
    expect(result.alerts[0].zoneId).toBe('z1');
    expect(result.lastAlerts.z1).toBe(NOW);
  });

  test('sortie de zone : le chrono est remis à zéro, aucune alerte', () => {
    const result = decideZoneAlerts({
      zones: [zone('HIGH_RISK', 10)],
      entered: { z1: NOW - 15 * 60 * 1000 },
      lastAlerts: {},
      position: { latitude: 10, longitude: 10 },
      now: NOW,
    });
    expect(result.alerts).toHaveLength(0);
    expect(result.entered.z1).toBeUndefined();
    expect(result.changed).toBe(true);
  });
});