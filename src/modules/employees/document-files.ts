/** Largest employee document: 20 MB (see PURPOSE_RULES.EMPLOYEE_DOCUMENT). */
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
/** Files in one upload. */
export const MAX_DOCUMENT_FILES = 10;

/** What a document may be; checked from its bytes by FilesService. */
export const DOCUMENT_TYPES_TEXT =
  'PDF, image (JPEG, PNG, WebP, HEIC), Word or Excel';
