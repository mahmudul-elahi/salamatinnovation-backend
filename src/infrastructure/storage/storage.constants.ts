/** The bucket every file is in (private: reached through signed links or the API). */
export const FILES_DISK = 'files';

/**
 * The same bucket, addressed as browsers reach it (MINIO_PUBLIC_URL). Only
 * signs links: download and upload URLs are made for this host.
 */
export const SIGNING_DISK = 'signing';
