import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { STATE_KEY } from './storage';
import { notifyPassive } from './notifications';
import { SafetyZone } from '../types';

/**
 * Surveillance des zones de sécurité **écran éteint**.
 *
 * Jusqu'ici, le suivi s'arrêtait dès que l'app passait en arrière-plan : la
 * promesse « SEYLI veille sur tes zones » n'était vraie que l'app ouverte.
 * Android exige pour cela un service de premier plan (notification visible) et
 * l'autorisation « Position : Autoriser tout le temps ».
 *
 * Règle d'alerte, identique à l'écran Zones : **uniquement** les zones à haut
 * risque, et **uniquement** après le délai de séjour (`dwellThresholdMinutes`)
 * configuré pour la zone. Entrer dans une zone de vigilance ne notifie jamais.
 */

export const ZONE_TASK = 'seyli-zone-monitor';
/** Dernière alerte par zone (anti-spam après une alerte déjà envoyée). */
const ALERTS_KEY = 'seyli.zone.lastAlert.v2';
/** Horodatage d'entrée par zone : c'est lui qui mesure le séjour. */
const ENTERED_KEY = 'seyli.zone.entered.v2';
const ALERT_COOLDOWN_MS = 30 * 60 * 1000;
const EARTH_RADIUS = 6371000;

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
 * La tâche doit être déclarée au niveau module (avant que le système ne la
 * réclame), sinon Android la relance sans handler et ne fait rien.
 */
if (!TaskManager.isTaskDefined(ZONE_TASK)) {
  TaskManager.defineTask<{ locations?: Location.LocationObject[] }>(ZONE_TASK, async ({ data, error }) => {
    if (error) return;
    const position = data?.locations?.[data.locations.length - 1];
    if (!position) return;

    try {
      const raw = await AsyncStorage.getItem(STATE_KEY);
      if (!raw) return;
      const state = JSON.parse(raw) as { zones?: SafetyZone[]; monitoring?: boolean };
      if (!state.monitoring) return;
      // Seules les zones à haut risque alertent, comme le promet l'écran Zones :
      // une zone de vigilance ne doit pas réveiller quelqu'un à 3 h du matin.
      const zones = (state.zones ?? []).filter(
        (zone) => zone.enabled && zone.riskLevel === 'HIGH_RISK'
      );
      if (!zones.length) return;

      const [storedAlerts, storedEntered] = await Promise.all([
        AsyncStorage.getItem(ALERTS_KEY),
        AsyncStorage.getItem(ENTERED_KEY),
      ]);
      const lastAlerts = storedAlerts ? (JSON.parse(storedAlerts) as Record<string, number>) : {};
      const entered = storedEntered ? (JSON.parse(storedEntered) as Record<string, number>) : {};
      const now = Date.now();
      let changed = false;

      for (const zone of zones) {
        const distance = distanceMeters(
          position.coords.latitude,
          position.coords.longitude,
          zone.latitude,
          zone.longitude
        );

        if (distance > zone.radiusMeters) {
          // Sortie de zone : on oublie l'entrée pour qu'un nouveau passage
          // reparte d'un séjour à zéro (et puisse alerter à nouveau).
          if (entered[zone.id] !== undefined || lastAlerts[zone.id] !== undefined) {
            delete entered[zone.id];
            delete lastAlerts[zone.id];
            changed = true;
          }
          continue;
        }

        // Premier point vu dans la zone : on démarre le chrono ici. Le séjour
        // est donc compté au plus tôt depuis la détection, jamais deviné.
        if (entered[zone.id] === undefined) {
          entered[zone.id] = now;
          changed = true;
          continue;
        }

        const dwellMs = now - entered[zone.id];
        if (dwellMs < zone.dwellThresholdMinutes * 60_000) continue;
        if (now - (lastAlerts[zone.id] ?? 0) < ALERT_COOLDOWN_MS) continue;

        lastAlerts[zone.id] = now;
        changed = true;
        await notifyPassive(
          `SEYLI · ${zone.name}`,
          `Zone à haut risque depuis ${Math.max(
            1,
            Math.round(dwellMs / 60_000)
          )} min. Ouvre SEYLI pour confirmer ton check-in.`,
        );
      }

      if (changed) {
        await Promise.all([
          AsyncStorage.setItem(ALERTS_KEY, JSON.stringify(lastAlerts)),
          AsyncStorage.setItem(ENTERED_KEY, JSON.stringify(entered)),
        ]);
      }
    } catch {
      // Une tâche d'arrière-plan ne doit jamais lever : Android la tuerait.
    }
  });
}

export interface MonitorResult {
  ok: boolean;
  reason?: string;
}

let lastReason: string | null = null;

/**
 * Démarre (ou confirme) le suivi en arrière-plan. Idempotent : appelable à
 * chaque activation du réglage comme à chaque démarrage de l'app.
 */
export async function startZoneMonitor(): Promise<MonitorResult> {
  try {
    const foreground = await Location.getForegroundPermissionsAsync();
    if (!foreground.granted) {
      const asked = await Location.requestForegroundPermissionsAsync();
      if (!asked.granted) {
        lastReason = 'Position refusée : active-la dans Réglages → Autorisations.';
        return { ok: false, reason: lastReason };
      }
    }

    const background = await Location.requestBackgroundPermissionsAsync();
    if (!background.granted) {
      lastReason =
        'Android demande « Autoriser tout le temps » pour surveiller tes zones écran éteint.';
      return { ok: false, reason: lastReason };
    }

    const already = await Location.hasStartedLocationUpdatesAsync(ZONE_TASK).catch(() => false);
    if (already) {
      lastReason = null;
      return { ok: true };
    }

    await Location.startLocationUpdatesAsync(ZONE_TASK, {
      accuracy: Location.Accuracy.Balanced,
      timeInterval: 60_000,
      distanceInterval: 150,
      pausesUpdatesAutomatically: false,
      foregroundService: {
        notificationTitle: 'SEYLI veille sur tes zones',
        notificationBody: 'Suivi actif. Tu peux l’arrêter depuis l’écran Zones.',
        notificationColor: '#E8457A',
      },
    });
    lastReason = null;
    return { ok: true };
  } catch (error) {
    lastReason =
      error instanceof Error
        ? error.message
        : 'Suivi en arrière-plan indisponible sur cet appareil.';
    return { ok: false, reason: lastReason };
  }
}

export async function stopZoneMonitor(): Promise<void> {
  try {
    const started = await Location.hasStartedLocationUpdatesAsync(ZONE_TASK).catch(() => false);
    if (started) await Location.stopLocationUpdatesAsync(ZONE_TASK);
  } catch {
    // Rien à arrêter.
  }
}

/**
 * Au démarrage : reprend le suivi si le réglage était actif **et** que
 * l'autorisation est déjà acquise — sinon Android afficherait une boîte de
 * dialogue « position en arrière-plan » au lancement, sans contexte.
 */
export async function resumeZoneMonitor(): Promise<void> {
  try {
    const background = await Location.getBackgroundPermissionsAsync();
    if (!background.granted) return;
    await startZoneMonitor();
  } catch {
    // L'écran Zones redemandera explicitement si besoin.
  }
}

export async function ensureZoneMonitor(monitoring: boolean): Promise<void> {
  if (monitoring) {
    await resumeZoneMonitor();
  } else {
    await stopZoneMonitor();
  }
}

export function zoneMonitorReason() {
  return lastReason;
}
