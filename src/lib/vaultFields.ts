import { bytesToUtf8, utf8ToBytes } from '@noble/ciphers/utils.js';
import { Evidence } from '../types';
import { base64ToBytes, bytesToBase64 } from './base64';
import { openBytes, sealBytes, VAULT_NONCE_BYTES } from './vaultCipher';
import { getVaultKey, randomBytes } from './vaultKey';

/**
 * Chiffrement du contenu des preuves (titre, extrait, notes) dans le state.
 *
 * Le state reste du JSON dans AsyncStorage, mais ces trois champs y sont
 * remplacés par `vault1:<base64 du contenu scellé>`. La tâche de fond des zones
 * lit ce même JSON et n'a besoin que des zones : elle recopie les champs
 * chiffrés sans les toucher, donc le suivi d'arrière-plan reste fonctionnel.
 *
 * Une valeur sans préfixe est du texte en clair : c'est le cas des preuves
 * écrites par les versions ≤ 1.0.9, réécrites chiffrées à la première
 * sauvegarde. Aucune migration bloquante n'est donc nécessaire.
 */

const PREFIX = 'vault1:';

export const LOCKED_TITLE = 'Preuve illisible';
export const LOCKED_EXCERPT =
  'La clé de chiffrement du coffre a disparu de cet appareil : ce contenu ne peut plus être déchiffré.';

export function isSealedField(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

async function sealField(value: string, key: Uint8Array): Promise<string | null> {
  const nonce = await randomBytes(VAULT_NONCE_BYTES);
  if (!nonce) return null;
  return PREFIX + bytesToBase64(sealBytes(utf8ToBytes(value), key, nonce));
}

async function openField(value: string, key: Uint8Array): Promise<string | null> {
  if (!isSealedField(value)) return value;
  const plain = openBytes(base64ToBytes(value.slice(PREFIX.length)), key);
  return plain ? bytesToUtf8(plain) : null;
}

/** Prépare une preuve pour le disque : les champs sensibles sont scellés. */
export async function sealEvidence(ev: Evidence): Promise<Evidence> {
  if (ev.unreadable) return ev;
  const key = await getVaultKey();
  if (!key) return ev;
  const [title, excerpt, notes] = await Promise.all([
    sealField(ev.title, key),
    sealField(ev.contentExcerpt, key),
    ev.notes ? sealField(ev.notes, key) : Promise.resolve(undefined),
  ]);
  // Sans nonce aléatoire, on préfère garder le texte lisible que le perdre.
  if (!title || !excerpt) return ev;
  return { ...ev, title, contentExcerpt: excerpt, notes: notes ?? undefined };
}

export interface OpenedEvidences {
  evidences: Evidence[];
  /** Preuves dont le contenu chiffré n'a pas pu être rouvert, telles qu'écrites. */
  locked: Map<string, Evidence>;
}

/** Rouvre le contenu des preuves pour l'affichage, sans jamais détruire un contenu illisible. */
export async function openEvidences(list: Evidence[]): Promise<OpenedEvidences> {
  const key = await getVaultKey();
  const locked = new Map<string, Evidence>();
  const evidences: Evidence[] = [];

  for (const ev of list) {
    const sealed = isSealedField(ev.title) || isSealedField(ev.contentExcerpt) || isSealedField(ev.notes);
    if (!sealed) {
      // Preuve des versions ≤ 1.0.9, encore en clair : elle sera chiffrée à la
      // prochaine sauvegarde.
      evidences.push(ev);
      continue;
    }
    const title = key ? await openField(ev.title, key) : null;
    const excerpt = key ? await openField(ev.contentExcerpt, key) : null;
    const notes = key && ev.notes ? await openField(ev.notes, key) : ev.notes;
    if (title == null || excerpt == null) {
      locked.set(ev.id, ev);
      evidences.push({ ...ev, title: LOCKED_TITLE, contentExcerpt: LOCKED_EXCERPT, notes: undefined, unreadable: true });
      continue;
    }
    evidences.push({ ...ev, title, contentExcerpt: excerpt, notes: notes ?? undefined });
  }

  return { evidences, locked };
}

/** Écrit les preuves : contenu scellé, sauf celles qu'on n'a pas pu rouvrir. */
export async function sealEvidences(
  list: Evidence[],
  locked: Map<string, Evidence>
): Promise<Evidence[]> {
  const out: Evidence[] = [];
  for (const ev of list) {
    const original = locked.get(ev.id);
    if (original) {
      out.push(original);
      continue;
    }
    const { unreadable: _unreadable, ...rest } = ev;
    out.push(await sealEvidence(rest as Evidence));
  }
  return out;
}
