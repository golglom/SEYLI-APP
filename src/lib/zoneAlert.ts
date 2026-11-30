import { SafetyZone } from '../types';

export const ZONE_ALERT_COOLDOWN_MS = 30 * 60 * 1000;
const EARTH_RADIUS = 6371000;

export interface ZoneAlertPosition {
  latitude: number;
  longitude: number;
}

export interface ZoneAlertDecisionInput {
  zones: SafetyZone[];
  entered: Record<string, number>;
  lastAlerts: Record<string, number>;
  position: ZoneAlertPosition;
  now: number;
}

export interface ZoneAlertItem {
  zoneId: string;
  zoneName: string;
  minutes: number;
}

export interface ZoneAlertDecisionResult {
  entered: Record<string, number>;
  lastAlerts: Record<string, number>;
  alerts: ZoneAlertItem[];
  changed: boolean;
}

function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number) {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Décide, de façon pure (sans I/O, sans modules natifs), quelles zones à
 * haut risque déclenchent une alerte, et met à jour les chronos d'entrée.
 *
 * Règle : uniquement les zones à haut risque, et uniquement après le délai de
 * séjour (`dwellThresholdMinutes`) configuré pour la zone. Sortir du rayon
 * remet le chrono à zéro.
 */
export function decideZoneAlerts(input: ZoneAlertDecisionInput): ZoneAlertDecisionResult {
  const entered: Record<string, number> = { ...input.entered };
  const lastAlerts: Record<string, number> = { ...input.lastAlerts };
  const alerts: ZoneAlertItem[] = [];
  let changed = false;

  for (const zone of input.zones) {
    // Seules les zones à haut risque alertent ; une zone de vigilance ou sûre
    // ne doit jamais notifier, même avec un long séjour.
    if (!zone.enabled || zone.riskLevel !== 'HIGH_RISK') {
      if (entered[zone.id] !== undefined || lastAlerts[zone.id] !== undefined) {
        delete entered[zone.id];
        delete lastAlerts[zone.id];
        changed = true;
      }
      continue;
    }

    const distance = distanceMeters(
      input.position.latitude,
      input.position.longitude,
      zone.latitude,
      zone.longitude
    );

    if (distance > zone.radiusMeters) {
      // Sortie : on oublie l'entrée pour qu'un nouveau passage reparte d'un
      // séjour à zéro (et puisse alerter à nouveau).
      if (entered[zone.id] !== undefined || lastAlerts[zone.id] !== undefined) {
        delete entered[zone.id];
        delete lastAlerts[zone.id];
        changed = true;
      }
      continue;
    }

    // Premier point vu dans la zone : on démarre le chrono ici.
    if (entered[zone.id] === undefined) {
      entered[zone.id] = input.now;
      changed = true;
      continue;
    }

    const dwellMs = input.now - entered[zone.id];
    if (dwellMs < zone.dwellThresholdMinutes * 60_000) continue;
    if (input.now - (lastAlerts[zone.id] ?? 0) < ZONE_ALERT_COOLDOWN_MS) continue;

    lastAlerts[zone.id] = input.now;
    changed = true;
    alerts.push({
      zoneId: zone.id,
      zoneName: zone.name,
      minutes: Math.max(1, Math.round(dwellMs / 60_000)),
    });
  }

  return { entered, lastAlerts, alerts, changed };
}