import * as FileSystem from 'expo-file-system/legacy';
import { base64ToBytes, bytesToBase64 } from './base64';
import { openBytes, sealBytes, VAULT_NONCE_BYTES } from './vaultCipher';
import { getVaultKey, randomBytes } from './vaultKey';

/**
 * Dossier des captures conservées avec les preuves (documentDirectory survit aux
 * nettoyages de cache, contrairement au dossier temporaire du picker).
 *
 * Depuis 1.1, les captures y sont chiffrées (AES-256-GCM, clé dans le Keystore) :
 * un téléphone volé ou une sauvegarde extraite ne donne pas les images. Une
 * copie en clair est créée dans le cache uniquement pour l'affichage, et
 * supprimée quand le coffre se verrouille.
 */
const DOCUMENT_DIR = FileSystem.documentDirectory ?? '';
const CAPTURE_DIR = `${DOCUMENT_DIR}captures/`;
const PLAIN_DIR = `${FileSystem.cacheDirectory ?? ''}captures-clair/`;
const ENCRYPTED_SUFFIX = '.enc';

export interface PickedImage {
  uri: string;
  base64: string;
  mimeType: string;
  /** Copie déchiffrée utilisable par `<Image>`, quand `uri` est chiffrée. */
  displayUri?: string;
}

function extensionFor(mimeType: string) {
  if (mimeType.includes('png')) return 'png';
  if (mimeType.includes('webp')) return 'webp';
  if (mimeType.includes('heic') || mimeType.includes('heif')) return 'heic';
  return 'jpg';
}

async function ensureDir(directory: string) {
  const info = await FileSystem.getInfoAsync(directory);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  }
}

function plainName(uri: string) {
  const name = uri.slice(uri.lastIndexOf('/') + 1).replace(/\.enc$/, '');
  return `${PLAIN_DIR}${name}`;
}

/**
 * Recopie la capture dans le stockage de l'app et renvoie une URI `file://`.
 *
 * Le sélecteur Android rend une URI `content://media/picker/...` : Glide, le
 * chargeur d'images de React Native, n'arrive pas à la relire une fois
 * l'activité du sélecteur refermée (`setDataSource failed: status = 0x80000000`),
 * d'où une capture jamais affichée ni archivée. Les octets sont déjà en mémoire
 * (`base64`), on les écrit donc nous-mêmes : l'aperçu, l'analyse et la preuve
 * pointent ensuite vers un fichier que l'app possède.
 */
export async function persistCapture(base64: string, mimeType: string): Promise<string> {
  if (!FileSystem.documentDirectory) {
    throw new Error('Stockage interne indisponible sur cet appareil.');
  }
  await ensureDir(CAPTURE_DIR);
  const stamp = Date.now();
  const key = await getVaultKey();
  const nonce = key ? await randomBytes(VAULT_NONCE_BYTES) : null;
  if (key && nonce) {
    const sealed = sealBytes(base64ToBytes(base64), key, nonce);
    const uri = `${CAPTURE_DIR}capture-${stamp}${ENCRYPTED_SUFFIX}`;
    await FileSystem.writeAsStringAsync(uri, bytesToBase64(sealed), {
      encoding: FileSystem.EncodingType.Base64,
    });
    return uri;
  }
  // Keystore indisponible : on préfère une capture en clair à une capture perdue.
  const uri = `${CAPTURE_DIR}capture-${stamp}.${extensionFor(mimeType)}`;
  await FileSystem.writeAsStringAsync(uri, base64, { encoding: FileSystem.EncodingType.Base64 });
  return uri;
}

/**
 * Déchiffre une capture dans le cache pour l'afficher, et renvoie l'URI lisible.
 * Renvoie `null` si le fichier a été altéré ou si la clé a disparu.
 */
export async function materializeCapture(uri?: string): Promise<string | null> {
  if (!uri) return null;
  if (!uri.endsWith(ENCRYPTED_SUFFIX)) return uri;
  const key = await getVaultKey();
  if (!key) return null;
  try {
    const raw = await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    const plain = openBytes(base64ToBytes(raw), key);
    if (!plain) return null;
    await ensureDir(PLAIN_DIR);
    const out = plainName(uri);
    await FileSystem.writeAsStringAsync(out, bytesToBase64(plain), {
      encoding: FileSystem.EncodingType.Base64,
    });
    return out;
  } catch {
    return null;
  }
}

/** Supprime les copies en clair : à appeler dès que le coffre se referme. */
export async function clearPlainCaptures(): Promise<void> {
  try {
    await FileSystem.deleteAsync(PLAIN_DIR, { idempotent: true });
  } catch {
    // Déjà absent.
  }
}

/** Supprime une capture devenue inutile (retrait avant analyse, preuve effacée). */
export async function discardCapture(uri?: string) {
  if (!uri || !uri.startsWith(CAPTURE_DIR)) return;
  await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
  await FileSystem.deleteAsync(plainName(uri), { idempotent: true }).catch(() => {});
}

/**
 * Chiffre les captures écrites en clair par les versions ≤ 1.0.9 et renvoie la
 * correspondance ancienne → nouvelle URI, pour corriger les preuves du state.
 */
export async function migrateLegacyCaptures(): Promise<Record<string, string>> {
  const moved: Record<string, string> = {};
  if (!FileSystem.documentDirectory) return moved;
  const key = await getVaultKey();
  if (!key) return moved;
  let files: string[] = [];
  try {
    const info = await FileSystem.getInfoAsync(CAPTURE_DIR);
    if (!info.exists) return moved;
    files = await FileSystem.readDirectoryAsync(CAPTURE_DIR);
  } catch {
    return moved;
  }
  for (const file of files) {
    if (file.endsWith(ENCRYPTED_SUFFIX)) continue;
    const from = `${CAPTURE_DIR}${file}`;
    try {
      const raw = await FileSystem.readAsStringAsync(from, {
        encoding: FileSystem.EncodingType.Base64,
      });
      const nonce = await randomBytes(VAULT_NONCE_BYTES);
      if (!nonce) break;
      const sealed = sealBytes(base64ToBytes(raw), key, nonce);
      const to = `${CAPTURE_DIR}${file.replace(/\.[^./]+$/, '')}${ENCRYPTED_SUFFIX}`;
      await FileSystem.writeAsStringAsync(to, bytesToBase64(sealed), {
        encoding: FileSystem.EncodingType.Base64,
      });
      await FileSystem.deleteAsync(from, { idempotent: true });
      moved[from] = to;
    } catch {
      // Fichier illisible : on le laisse en place plutôt que de le détruire.
    }
  }
  return moved;
}
