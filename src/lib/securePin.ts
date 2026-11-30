import * as SecureStore from 'expo-secure-store';

/**
 * Le hachage du code du coffre vit dans le Keystore Android (chiffré, lié à
 * l'appareil) et non plus dans AsyncStorage, où il était lisible dans une
 * sauvegarde. Le state persisté ne garde qu'un marqueur : « un code existe ».
 */

const KEY = 'seyli.coffre.pin.v1';

/** Valeur stockée dans `state.pinHash` quand le vrai hachage est dans le Keystore. */
export const PIN_IN_KEYSTORE = 'keystore';

export interface PinRecord {
  salt: string;
  hash: string;
}

export async function writePinRecord(record: PinRecord): Promise<boolean> {
  try {
    await SecureStore.setItemAsync(KEY, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

export async function readPinRecord(): Promise<PinRecord | null> {
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PinRecord;
    return parsed?.salt && parsed?.hash ? parsed : null;
  } catch {
    return null;
  }
}

export async function clearPinRecord(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(KEY);
  } catch {
    // Déjà absent.
  }
}
