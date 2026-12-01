import { describe, expect, test } from 'bun:test';
import { base64ToBytes, bytesToBase64 } from './base64';
import { isSealed, openBytes, sealBytes, VAULT_NONCE_BYTES } from './vaultCipher';

const key = new Uint8Array(32).fill(7);
const otherKey = new Uint8Array(32).fill(9);
const nonce = new Uint8Array(VAULT_NONCE_BYTES).fill(3);

describe('vaultCipher', () => {
  test('un contenu scellé se rouvre à l’identique', () => {
    const plain = new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x10, 0x42]);
    const sealed = sealBytes(plain, key, nonce);
    expect(isSealed(sealed)).toBe(true);
    expect(Array.from(openBytes(sealed, key) ?? [])).toEqual(Array.from(plain));
    // Le clair ne doit pas apparaître tel quel dans le fichier.
    expect(Array.from(sealed).includes(0x10)).toBe(false);
  });

  test('une mauvaise clé ne rend rien', () => {
    const sealed = sealBytes(new Uint8Array([1, 2, 3]), key, nonce);
    expect(openBytes(sealed, otherKey)).toBeNull();
  });

  test('un fichier altéré est refusé plutôt que rendu à moitié', () => {
    const sealed = sealBytes(new Uint8Array([1, 2, 3, 4]), key, nonce);
    sealed[sealed.length - 1] ^= 0xff;
    expect(openBytes(sealed, key)).toBeNull();
  });

  test('un fichier qui n’est pas du coffre est refusé', () => {
    expect(openBytes(new Uint8Array([0xff, 0xd8, 0xff]), key)).toBeNull();
  });
});

describe('base64', () => {
  test('fait l’aller-retour sur des tailles non multiples de trois', () => {
    for (const size of [0, 1, 2, 3, 4, 17, 300]) {
      const bytes = new Uint8Array(size);
      for (let i = 0; i < size; i += 1) bytes[i] = (i * 37) % 256;
      expect(Array.from(base64ToBytes(bytesToBase64(bytes)))).toEqual(Array.from(bytes));
    }
  });
});
