import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

/**
 * Notifications locales Android.
 *
 * Sans ce module, SEYLI ne pouvait prévenir personne de l'extérieur de l'app :
 * une zone à risque traversée écran éteint, un SOS envoyé, une preuve exportée
 * restaient invisibles. Les alertes sont **locales** (aucun serveur, aucune
 * donnée envoyée) : Android les affiche depuis l'appareil.
 */

export const ALERT_CHANNEL = 'seyli-alerts';

let handlerSet = false;

/**
 * Handler global : sans lui, une notification reçue app ouverte n'afficherait
 * rien du tout. À appeler tôt (démarrage), avant toute planification.
 */
export function installNotificationHandler() {
  if (handlerSet) return;
  handlerSet = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

/** Crée le canal Android (obligatoire depuis Android 8 pour avoir du son). */
async function ensureChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(ALERT_CHANNEL, {
    name: 'Alertes SEYLI',
    description: 'Zones à risque, SOS et rappels de sécurité.',
    importance: Notifications.AndroidImportance.HIGH,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    vibrationPattern: [0, 250, 200, 250],
    lightColor: '#E8457A',
    sound: 'default',
    showBadge: true,
    bypassDnd: false,
  }).catch(() => undefined);
}

/** Prépare le canal et renvoie l'état réel de l'autorisation. */
export async function notificationsGranted(): Promise<boolean> {
  installNotificationHandler();
  await ensureChannel();
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    if (!current.canAskAgain) return false;
    const asked = await Notifications.requestPermissionsAsync();
    return asked.granted;
  } catch {
    return false;
  }
}

/** Vérifie l'autorisation sans jamais ouvrir de boîte de dialogue. */
async function allowedSilently(): Promise<boolean> {
  try {
    await ensureChannel();
    return (await Notifications.getPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

/**
 * Affiche une alerte immédiate. Ne lève jamais : une notification refusée ne
 * doit pas faire échouer l'action métier (SOS, check-in, export).
 */
async function deliver(title: string, body: string): Promise<boolean> {
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        sound: 'default',
        color: '#E8457A',
        priority: Notifications.AndroidNotificationPriority.HIGH,
        ...(Platform.OS === 'android' ? { categoryIdentifier: 'seyli-alert' } : {}),
      },
      trigger:
        Platform.OS === 'android'
          ? {
              type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
              seconds: 1,
              channelId: ALERT_CHANNEL,
            }
          : null,
    });
    return true;
  } catch {
    return false;
  }
}

/** Alerte demandée par l'utilisatrice : peut ouvrir la demande d'autorisation. */
export async function notifyNow(title: string, body: string): Promise<boolean> {
  if (!(await notificationsGranted())) return false;
  return deliver(title, body);
}

/**
 * Alerte envoyée depuis une tâche d'arrière-plan : on ne peut pas y afficher de
 * boîte de dialogue, donc on se contente de l'autorisation déjà accordée.
 */
export async function notifyPassive(title: string, body: string): Promise<boolean> {
  if (!(await allowedSilently())) return false;
  installNotificationHandler();
  return deliver(title, body);
}

