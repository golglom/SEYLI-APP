import { Alert, Linking, PermissionsAndroid, Platform } from 'react-native';

/**
 * Couche unique pour les autorisations Android.
 *
 * Sur Android, une fonctionnalité ne marche que si **trois** conditions sont
 * réunies : la permission est déclarée dans le manifeste, elle a été accordée
 * par l'utilisateur, et le matériel existe (caméra, GPS, capteur d'empreintes).
 * L'application demandait jusqu'ici chaque permission au moment de l'usage, sans
 * jamais expliquer un refus définitif : l'écran restait bloqué sans issue.
 *
 * Ici on sait répondre aux trois cas : accorder, redemander, ou envoyer vers les
 * réglages système quand Android ne réaffichera plus la boîte de dialogue.
 */

export type PermissionKey =
  | 'camera'
  | 'photos'
  | 'location'
  | 'backgroundLocation'
  | 'notifications'
  | 'sms'
  | 'biometrics';

export type PermissionStatus = 'granted' | 'denied' | 'blocked' | 'not_required' | 'unsupported';

export interface PermissionState {
  key: PermissionKey;
  label: string;
  /** Pourquoi SEYLI en a besoin, en une phrase. */
  rationale: string;
  status: PermissionStatus;
  /** Précision affichable (ex. « 2 empreintes enregistrées »). */
  detail: string;
}

const P = PermissionsAndroid.PERMISSIONS as unknown as Record<string, string>;
type AndroidPermission = Parameters<typeof PermissionsAndroid.check>[0];
const asPermission = (value: string) => value as unknown as AndroidPermission;

/** Niveau d'API Android (0 hors Android). */
export const androidApiLevel = () =>
  Platform.OS === 'android' ? Number(Platform.Version) || 0 : 0;

export const isAndroid = Platform.OS === 'android';

/**
 * Depuis Android 13 (API 33), expo-image-picker passe par le sélecteur de photos
 * du système : aucune permission de stockage n'est demandée ni nécessaire.
 * En dessous, il faut READ_EXTERNAL_STORAGE (déclarée avec maxSdkVersion=32).
 */
function photosPermission(): string | null {
  if (!isAndroid) return null;
  return androidApiLevel() >= 33 ? null : P.READ_EXTERNAL_STORAGE ?? null;
}

function permissionFor(key: PermissionKey): string | null {
  switch (key) {
    case 'camera':
      return P.CAMERA ?? null;
    case 'photos':
      return photosPermission();
    case 'location':
      return P.ACCESS_FINE_LOCATION ?? null;
    case 'backgroundLocation':
      // Android 10+ : accordée à part (« Autoriser tout le temps »).
      return androidApiLevel() >= 29 ? (P.ACCESS_BACKGROUND_LOCATION ?? null) : null;
    case 'sms':
      return P.SEND_SMS ?? null;
    default:
      return null;
  }
}

async function granted(permission: string | null): Promise<boolean> {
  if (!permission) return true;
  try {
    return await PermissionsAndroid.check(asPermission(permission));
  } catch {
    return false;
  }
}

/** Ouvre la fiche de l'application dans les réglages Android. */
export function openAppSettings() {
  Linking.openSettings().catch(() =>
    Alert.alert(
      'Réglages indisponibles',
      'Ouvre Réglages → Applications → SEYLI → Autorisations.'
    )
  );
}

/** Ouvre les réglages de sécurité (empreinte / visage) du téléphone. */
export function openSecuritySettings() {
  const open = Linking.openSettings.bind(Linking);
  // `sendIntent` existe sur Android depuis React Native 0.63 : il mène
  // directement à l'écran des empreintes au lieu des réglages de l'app.
  const linking = Linking as unknown as {
    sendIntent?: (action: string) => Promise<unknown>;
  };
  if (isAndroid && typeof linking.sendIntent === 'function') {
    linking
      .sendIntent('android.settings.SECURITY_SETTINGS')
      .catch(() => open())
      .then(() => undefined);
    return;
  }
  open();
}

/** Alertes de refus : propose toujours une sortie vers les réglages. */
export function explainDenied(key: PermissionKey, blocked: boolean) {
  const copy: Record<PermissionKey, string> = {
    camera: 'SEYLI a besoin de la caméra pour photographier un message et l’archiver comme preuve.',
    photos: 'SEYLI a besoin d’accéder à tes photos pour joindre une capture à une preuve.',
    location: 'SEYLI utilise ta position pour le SOS et les zones de sécurité.',
    backgroundLocation:
      'Sans « Autoriser tout le temps », le suivi de tes zones s’arrête quand l’app est fermée.',
    notifications:
      'SEYLI t’alerte quand tu entres dans une zone à risque, même écran éteint.',
    sms: 'SEYLI envoie l’alerte SOS par SMS à tes proches de confiance.',
    biometrics: 'Enregistre une empreinte ou un visage dans les réglages du téléphone pour verrouiller le coffre.',
  };
  Alert.alert(
    blocked ? 'Autorisation bloquée' : 'Autorisation refusée',
    `${copy[key]}\n\n${
      blocked
        ? 'Android ne redemandera plus : ouvre les réglages et choisis « Autoriser ».'
        : 'Tu peux réessayer quand tu veux depuis Réglages → Autorisations.'
    }`,
    [
      { text: 'Plus tard', style: 'cancel' },
      {
        text: 'Ouvrir les réglages',
        onPress: key === 'biometrics' ? openSecuritySettings : openAppSettings,
      },
    ]
  );
}

/**
 * Demande une permission et renvoie son état réel. `blocked` distingue le refus
 * définitif (Android n'affichera plus la boîte) du refus simple.
 */
export async function requestPermission(key: PermissionKey): Promise<PermissionStatus> {
  if (!isAndroid) return 'not_required';

  if (key === 'biometrics') {
    // Aucune demande possible : l'enrôlement se fait dans les réglages système.
    const state = await biometricStatus();
    return state.status;
  }

  if (key === 'notifications') return (await notificationsStatus(true)).status;

  const permission = permissionFor(key);
  if (!permission) return 'not_required';
  if (await granted(permission)) return 'granted';

  try {
    const result = await PermissionsAndroid.request(asPermission(permission));
    if (result === PermissionsAndroid.RESULTS.GRANTED) return 'granted';
    if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) return 'blocked';
    return 'denied';
  } catch {
    return 'denied';
  }
}

/** État sans boîte de dialogue (lecture seule). */
export async function permissionStatus(key: PermissionKey): Promise<PermissionStatus> {
  if (!isAndroid) return 'not_required';
  if (key === 'biometrics') return (await biometricStatus()).status;
  if (key === 'notifications') return (await notificationsStatus(false)).status;
  const permission = permissionFor(key);
  if (!permission) return 'not_required';
  return (await granted(permission)) ? 'granted' : 'denied';
}

/**
 * Les notifications passent par le module Expo (canal + API 33) : c'est lui qui
 * sait aussi si Android ne reposera plus la question.
 */
async function notificationsStatus(
  ask: boolean
): Promise<{ status: PermissionStatus; detail: string }> {
  try {
    const Notifications = await import('expo-notifications');
    let settings = await Notifications.getPermissionsAsync();
    if (!settings.granted && ask && settings.canAskAgain) {
      settings = await Notifications.requestPermissionsAsync();
    }
    if (settings.granted) {
      return { status: 'granted', detail: 'Alertes autorisées sur cet appareil.' };
    }
    if (!settings.canAskAgain) {
      return {
        status: 'blocked',
        detail: 'Refusé dans les réglages Android : SEYLI ne peut plus te prévenir.',
      };
    }
    return { status: 'denied', detail: 'Non autorisé — appuie pour demander.' };
  } catch {
    return { status: 'unsupported', detail: 'Module de notifications indisponible dans ce build.' };
  }
}

async function biometricStatus(): Promise<{ status: PermissionStatus; detail: string }> {
  try {
    const LocalAuthentication = await import('expo-local-authentication');
    const [hasHardware, enrolled] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.isEnrolledAsync(),
    ]);
    if (!hasHardware) {
      return { status: 'unsupported', detail: 'Ce téléphone n’a pas de capteur biométrique.' };
    }
    if (!enrolled) {
      return { status: 'denied', detail: 'Aucune empreinte ni visage enregistré sur le téléphone.' };
    }
    const level = await LocalAuthentication.getEnrolledLevelAsync().catch(() => null);
    const detail =
      level === LocalAuthentication.SecurityLevel.BIOMETRIC_STRONG
        ? 'Empreinte ou visage enregistré (protection forte).'
        : 'Verrouillage d’écran enregistré, sans biométrie forte.';
    return { status: 'granted', detail };
  } catch {
    return { status: 'unsupported', detail: 'Module biométrique indisponible dans ce build.' };
  }
}

const META: { key: PermissionKey; label: string; rationale: string }[] = [
  {
    key: 'camera',
    label: 'Caméra',
    rationale: 'Photographier un message pour l’archiver comme preuve.',
  },
  {
    key: 'photos',
    label: 'Photos & captures',
    rationale: 'Joindre une capture d’écran à une preuve.',
  },
  {
    key: 'location',
    label: 'Position',
    rationale: 'Joindre ta position à l’alerte SOS et aux zones de sécurité.',
  },
  {
    key: 'backgroundLocation',
    label: 'Position en arrière-plan',
    rationale: 'Surveiller tes zones de sécurité même quand l’app est fermée.',
  },
  {
    key: 'notifications',
    label: 'Notifications',
    rationale: 'Te prévenir d’une zone à risque, écran éteint.',
  },
  {
    key: 'sms',
    label: 'SMS',
    rationale: 'Envoyer l’alerte SOS directement à tes proches.',
  },
  {
    key: 'biometrics',
    label: 'Biométrie',
    rationale: 'Verrouiller le coffre de preuves par empreinte ou visage.',
  },
];

/** Photographie des autorisations, pour l'écran Réglages. */
export async function readAllPermissions(): Promise<PermissionState[]> {
  return Promise.all(
    META.map(async (meta) => {
      if (meta.key === 'biometrics') {
        const biometrics = await biometricStatus();
        return { ...meta, status: biometrics.status, detail: biometrics.detail };
      }
      if (meta.key === 'notifications') {
        const notifications = await notificationsStatus(false);
        return { ...meta, status: notifications.status, detail: notifications.detail };
      }
      if (meta.key === 'backgroundLocation' && androidApiLevel() < 29) {
        return {
          ...meta,
          status: await permissionStatus('location'),
          detail: 'Sur cette version d’Android, la position suffit aussi en arrière-plan.',
        };
      }
      const status = await permissionStatus(meta.key);
      return {
        ...meta,
        status,
        detail:
          status === 'granted'
            ? 'Autorisé sur cet appareil.'
            : status === 'not_required'
              ? 'Non nécessaire sur cette version d’Android.'
              : 'Non autorisé — appuie pour demander.',
      };
    })
  );
}
