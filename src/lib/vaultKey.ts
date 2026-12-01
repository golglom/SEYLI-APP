import * as SecureStore from 'expo-secure-store';
import { base64ToBytes, bytesToBase64 } from './base64';
import { VAULT_KEY_BYTES } from './vaultCipher';

/**
 * Clé AES du coffre, dans le Keystore Android (`expo-secure-store`).
 *
 * Elle ne quitte jamais l'appareil et n'est jamais écrite dans le state : sans
 * elle, les fichiers du coffre restent illisibles. Un effacement du Keystore
 * (désinstallation, changement de verrouillage Android) rend les captures
 * irrécupérables : c'est le prix du chiffrement local.
 */

const KEY_NAME = 'seyli.coffre.cle.v1';

let cached: Uint8Array | null = null;

async function cryptoModule() {
  // Import paresseux, comme pour le hachage du code : un import natif en haut
  // de fichier casse le démarrage d'Expo Go 58 sur Android.
  return import('expo-crypto');
}

export async function randomBytes(length: number): Promise<Uint8Array | null> {
  try {
    const Crypto = await cryptoModule();
    return await Crypto.getRandomBytesAsync(length);
  } catch {
    return null;
  }
}

export async function getVaultKey(): Promise<Uint8Array | null> {
  if (cached) return cached;
  try {
    const stored = await SecureStore.getItemAsync(KEY_NAME);
    if (stored) {
      const key = base64ToBytes(stored);
      if (key.length === VAULT_KEY_BYTES) {
        cached = key;
        return key;
      }
    }
    const key = await randomBytes(VAULT_KEY_BYTES);
    if (!key) return null;
    await SecureStore.setItemAsync(KEY_NAME, bytesToBase64(key));
    cached = key;
    return key;
  } catch {
    return null;
  }
}
