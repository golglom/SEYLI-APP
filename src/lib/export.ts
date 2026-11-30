import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';

/**
 * Export d'un dossier en **fichier**.
 *
 * Avant, « Exporter le dossier » ne partageait que du texte brut dans le
 * presse-papiers : impossible de le joindre à un mail, une plainte ou un dépôt
 * de dossier. Ici le contenu est écrit dans le dossier privé de l'app, puis
 * remis au sélecteur Android (WhatsApp, Drive, Gmail, impression…).
 */

function safeName(name: string) {
  return name.replace(/[^a-zA-Z0-9._-]/g, '-');
}

export interface ShareFileOptions {
  /** Nom du fichier, sans dossier. */
  filename: string;
  /** Contenu texte (UTF-8). */
  body: string;
  /** Titre de la feuille de partage Android. */
  dialogTitle?: string;
  mimeType?: string;
}

/** Renvoie `true` si le fichier a bien été partagé, `false` si le partage n'est pas disponible. */
export async function shareTextFile({
  filename,
  body,
  dialogTitle = 'Partager le dossier SEYLI',
  mimeType = 'text/plain',
}: ShareFileOptions): Promise<string | null> {
  try {
    const available = await Sharing.isAvailableAsync();
    if (!available) return null;
    const directory = FileSystem.documentDirectory ?? FileSystem.cacheDirectory;
    if (!directory) return null;
    const uri = `${directory}${safeName(filename)}`;
    await FileSystem.writeAsStringAsync(uri, body, {
      encoding: FileSystem.EncodingType.UTF8,
    });
    await Sharing.shareAsync(uri, {
      mimeType,
      dialogTitle,
      UTI: mimeType === 'text/html' ? 'public.html' : 'public.plain-text',
    });
    return uri;
  } catch {
    return null;
  }
}

/** Nom de fichier daté, stable pour un même jour. */
export function dossierFilename(prefix = 'seyli-dossier', extension = 'txt') {
  const day = new Date().toISOString().slice(0, 10);
  return `${prefix}-${day}.${extension}`;
}
