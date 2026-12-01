import { gcm } from '@noble/ciphers/aes.js';

/**
 * Chiffrement des fichiers du coffre (captures d'écran).
 *
 * AES-256-GCM authentifie le contenu : un fichier modifié sur le disque ne se
 * déchiffre pas, il n'est jamais rendu à moitié. Le format sur disque est
 * « SEYLIV1 » + nonce (12 octets) + texte chiffré et son tag (16 octets).
 *
 * Ce module est volontairement pur (aucune I/O, aucun module natif) pour être
 * testable hors appareil ; la clé et les aléas viennent de `vaultKey`.
 */

const MAGIC = new Uint8Array([0x53, 0x45, 0x59, 0x4c, 0x49, 0x56, 0x31]); // SEYLIV1

export const VAULT_KEY_BYTES = 32;
export const VAULT_NONCE_BYTES = 12;
export const VAULT_SEALED_OVERHEAD = MAGIC.length + VAULT_NONCE_BYTES + 16;

export function isSealed(bytes: Uint8Array): boolean {
  if (bytes.length < VAULT_SEALED_OVERHEAD) return false;
  for (let i = 0; i < MAGIC.length; i += 1) {
    if (bytes[i] !== MAGIC[i]) return false;
  }
  return true;
}

export function sealBytes(plain: Uint8Array, key: Uint8Array, nonce: Uint8Array): Uint8Array {
  if (key.length !== VAULT_KEY_BYTES) throw new Error('Clé de coffre invalide.');
  if (nonce.length !== VAULT_NONCE_BYTES) throw new Error('Nonce de coffre invalide.');
  const body = gcm(key, nonce).encrypt(plain);
  const sealed = new Uint8Array(MAGIC.length + VAULT_NONCE_BYTES + body.length);
  sealed.set(MAGIC, 0);
  sealed.set(nonce, MAGIC.length);
  sealed.set(body, MAGIC.length + VAULT_NONCE_BYTES);
  return sealed;
}

/** Renvoie `null` si le fichier n'est pas un contenu du coffre ou a été altéré. */
export function openBytes(sealed: Uint8Array, key: Uint8Array): Uint8Array | null {
  if (key.length !== VAULT_KEY_BYTES || !isSealed(sealed)) return null;
  const nonce = sealed.subarray(MAGIC.length, MAGIC.length + VAULT_NONCE_BYTES);
  const body = sealed.subarray(MAGIC.length + VAULT_NONCE_BYTES);
  try {
    return gcm(key, nonce).decrypt(body);
  } catch {
    return null;
  }
}
