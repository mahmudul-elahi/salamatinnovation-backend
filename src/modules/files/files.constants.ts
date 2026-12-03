export const FILE_SCAN_QUEUE = 'file-scan';
export const FILE_SCAN_JOB = 'scan';

export interface FileScanJobData {
  fileId: string;
}

/** How long a signed link (private files) stays valid. */
export const SIGNED_URL_TTL = '1h';
/** How long a direct-upload link stays valid. */
export const UPLOAD_URL_TTL = '30m';
