import { fileTypeFromBuffer } from 'file-type';

/** Largest employee document, as in Laravel (max:20480 KB). */
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
/** Files in one upload. */
export const MAX_DOCUMENT_FILES = 10;

/**
 * File types a document may be, by extension as `file-type` detects them
 * from the file's bytes: PDFs, photos and scans, and Office files.
 */
const ALLOWED: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/**
 * Old .doc and .xls files share one container format (`cfb`), so the bytes
 * cannot tell them apart; the file name's extension decides between the two.
 */
const LEGACY_OFFICE: Record<string, string> = {
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
};

export const DOCUMENT_TYPES_TEXT = 'PDF, JPEG, PNG, WebP, HEIC, Word or Excel';

export interface DocumentType {
  /** Extension for the stored file, e.g. "pdf". */
  ext: string;
  /** Content type to store it with. */
  mimeType: string;
}

/**
 * What kind of document the file is, judged from its bytes, never from the
 * type the browser claimed (the name only tells .doc from .xls). Null for
 * anything not allowed.
 */
export async function detectDocumentType(
  buffer: Buffer,
  fileName: string,
): Promise<DocumentType | null> {
  const detected = await fileTypeFromBuffer(buffer);
  if (!detected) return null;
  if (detected.ext === 'cfb') {
    const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
    return ext in LEGACY_OFFICE ? { ext, mimeType: LEGACY_OFFICE[ext] } : null;
  }
  if (!(detected.ext in ALLOWED)) return null;
  return { ext: detected.ext, mimeType: ALLOWED[detected.ext] };
}

/**
 * The uploaded file name, safe to show and to send as a download name:
 * no folders, no control characters, at most 200 characters.
 */
export function cleanFileName(original: string, fallbackExt: string): string {
  // Multer reads multipart file names as latin1; browsers send UTF-8.
  const decoded = Buffer.from(original, 'latin1').toString('utf8');
  const base = decoded.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex -- removing them is the point
  const cleaned = base.replace(/[\u0000-\u001f\u007f"]/g, '').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return `document.${fallbackExt}`;
  }
  return cleaned.length > 200 ? cleaned.slice(-200) : cleaned;
}
