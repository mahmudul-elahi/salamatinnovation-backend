import { FileKind } from '@prisma/client';
import { fileTypeFromBuffer } from 'file-type';

/** What a file is, judged from its bytes. */
export interface DetectedType {
  kind: FileKind;
  /** Stored content type, e.g. "image/jpeg". */
  mimeType: string;
  /** Extension for its key, e.g. "jpg". */
  ext: string;
}

/**
 * Every type a file may be, by the extension `file-type` gives it. HTML,
 * SVG, scripts and archives are never accepted: files are served from the
 * API's own origin.
 */
const KNOWN: Record<string, Omit<DetectedType, 'ext'>> = {
  jpg: { kind: FileKind.IMAGE, mimeType: 'image/jpeg' },
  png: { kind: FileKind.IMAGE, mimeType: 'image/png' },
  webp: { kind: FileKind.IMAGE, mimeType: 'image/webp' },
  gif: { kind: FileKind.IMAGE, mimeType: 'image/gif' },
  avif: { kind: FileKind.IMAGE, mimeType: 'image/avif' },
  heic: { kind: FileKind.IMAGE, mimeType: 'image/heic' },
  pdf: { kind: FileKind.PDF, mimeType: 'application/pdf' },
  mp4: { kind: FileKind.VIDEO, mimeType: 'video/mp4' },
  m4v: { kind: FileKind.VIDEO, mimeType: 'video/mp4' },
  webm: { kind: FileKind.VIDEO, mimeType: 'video/webm' },
  mov: { kind: FileKind.VIDEO, mimeType: 'video/quicktime' },
  '3gp': { kind: FileKind.VIDEO, mimeType: 'video/3gpp' },
  // Audio is taken only by the chat inbox (WhatsApp voice notes are Opus).
  ogg: { kind: FileKind.AUDIO, mimeType: 'audio/ogg' },
  opus: { kind: FileKind.AUDIO, mimeType: 'audio/ogg' },
  mp3: { kind: FileKind.AUDIO, mimeType: 'audio/mpeg' },
  m4a: { kind: FileKind.AUDIO, mimeType: 'audio/mp4' },
  aac: { kind: FileKind.AUDIO, mimeType: 'audio/aac' },
  amr: { kind: FileKind.AUDIO, mimeType: 'audio/amr' },
  docx: {
    kind: FileKind.DOCUMENT,
    mimeType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
  xlsx: {
    kind: FileKind.SPREADSHEET,
    mimeType:
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  },
};

/**
 * Old .doc and .xls files share one container format (`cfb`), so the bytes
 * cannot tell them apart; the file name's extension decides between them.
 */
const LEGACY_OFFICE: Record<string, Omit<DetectedType, 'ext'>> = {
  doc: { kind: FileKind.DOCUMENT, mimeType: 'application/msword' },
  xls: { kind: FileKind.SPREADSHEET, mimeType: 'application/vnd.ms-excel' },
};

/** Bytes to read from the start of a file to tell its type. */
export const TYPE_SAMPLE_BYTES = 64 * 1024;

/**
 * The file's type from its first bytes (at least 4 KB; Office files may
 * need more), never from the type the browser claimed. Null for anything
 * this app does not store.
 */
export async function detectFileType(
  sample: Uint8Array,
  fileName: string,
): Promise<DetectedType | null> {
  const detected = await fileTypeFromBuffer(sample);
  if (!detected) return null;
  if (detected.ext === 'cfb') {
    const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
    return ext in LEGACY_OFFICE ? { ext, ...LEGACY_OFFICE[ext] } : null;
  }
  const known = KNOWN[detected.ext];
  return known ? { ext: detected.ext, ...known } : null;
}

/**
 * The uploaded file name, safe to show and to send as a download name: no
 * folders, no control characters, at most 200 characters. `latin1` decodes
 * names from multipart forms, which Multer reads as latin1.
 */
export function cleanFileName(
  original: string,
  fallbackExt: string,
  { latin1 = false }: { latin1?: boolean } = {},
): string {
  const decoded = latin1
    ? Buffer.from(original, 'latin1').toString('utf8')
    : original;
  const base = decoded.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex -- removing them is the point
  const cleaned = base.replace(/[\u0000-\u001f\u007f"]/g, '').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return `file.${fallbackExt}`;
  }
  return cleaned.length > 200 ? cleaned.slice(-200) : cleaned;
}
