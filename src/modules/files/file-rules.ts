import { FileKind, FilePurpose } from '@prisma/client';

const MB = 1024 * 1024;

export interface PurposeRule {
  /** Largest file of each kind it takes; kinds left out are refused. */
  maxBytes: Partial<Record<FileKind, number>>;
  /** Readable by anyone through /api/public/files. */
  isPublic: boolean;
  /** Folder in the bucket. */
  folder: string;
  /** Widths of the smaller WebP copies made of raster images. */
  variantWidths?: readonly number[];
  /** Download with a "save as" (attachment) rather than shown in the browser. */
  download?: boolean;
  /** Browsers may upload it straight to storage (POST /files/uploads). */
  directUpload?: boolean;
}

/** What each purpose accepts and how it is stored. */
export const PURPOSE_RULES: Record<FilePurpose, PurposeRule> = {
  MEDIA: {
    // Laravel's media library took 10 MB per file.
    maxBytes: {
      IMAGE: 10 * MB,
      PDF: 20 * MB,
      VIDEO: 500 * MB,
    },
    isPublic: true,
    folder: 'media',
    variantWidths: [320, 960, 1920],
    directUpload: true,
  },
  PUBLIC_IMAGE: {
    maxBytes: { IMAGE: 5 * MB },
    isPublic: true,
    folder: 'public',
  },
  EMPLOYEE_PHOTO: {
    maxBytes: { IMAGE: 10 * MB },
    isPublic: false,
    folder: 'employees/photos',
  },
  EMPLOYEE_DOCUMENT: {
    maxBytes: {
      IMAGE: 20 * MB,
      PDF: 20 * MB,
      DOCUMENT: 20 * MB,
      SPREADSHEET: 20 * MB,
    },
    isPublic: false,
    folder: 'employees/documents',
    download: true,
  },
  EXPORT: {
    // Made by the app (document jobs); the limits only guard against a
    // runaway report.
    maxBytes: { PDF: 500 * MB, SPREADSHEET: 500 * MB },
    isPublic: false,
    folder: 'exports',
    download: true,
  },
  PARTY_IMAGE: {
    // Contact and partner photos and logos, shrunk before they are stored.
    maxBytes: { IMAGE: 10 * MB },
    isPublic: false,
    folder: 'parties/images',
  },
  PARTY_DOCUMENT: {
    // Price lists, agreements, trade licences, NID copies.
    maxBytes: {
      IMAGE: 20 * MB,
      PDF: 20 * MB,
      DOCUMENT: 20 * MB,
      SPREADSHEET: 20 * MB,
    },
    isPublic: false,
    folder: 'parties/documents',
    download: true,
  },
  MONEY_ATTACHMENT: {
    // Bills, receipts and slips of expenses, income, deposits, withdrawals.
    maxBytes: {
      IMAGE: 20 * MB,
      PDF: 20 * MB,
      DOCUMENT: 20 * MB,
      SPREADSHEET: 20 * MB,
    },
    isPublic: false,
    folder: 'finance/attachments',
    download: true,
  },
  PURCHASE_BILL: {
    maxBytes: { IMAGE: 20 * MB, PDF: 20 * MB },
    isPublic: false,
    folder: 'purchases/bills',
    download: true,
  },
  SERVICE_ATTACHMENT: {
    maxBytes: { IMAGE: 20 * MB, PDF: 20 * MB },
    isPublic: false,
    folder: 'after-sales',
    download: true,
  },
  ATTENDANCE_SELFIE: {
    maxBytes: { IMAGE: 5 * MB },
    isPublic: false,
    folder: 'attendance',
  },
  HR_ATTACHMENT: {
    maxBytes: { IMAGE: 5 * MB, PDF: 5 * MB },
    isPublic: false,
    folder: 'hr',
    download: true,
  },
  JOB_APPLICATION: {
    // CVs and photos from the website's form.
    maxBytes: { IMAGE: 2 * MB, PDF: 2 * MB, DOCUMENT: 2 * MB },
    isPublic: false,
    folder: 'careers',
    download: true,
  },
  CHAT_ATTACHMENT: {
    // WhatsApp's own limits: 5 MB images, 16 MB video and audio, 100 MB
    // documents. Agents upload through POST /chat/attachments (16 MB).
    maxBytes: {
      IMAGE: 5 * MB,
      VIDEO: 16 * MB,
      AUDIO: 16 * MB,
      PDF: 100 * MB,
      DOCUMENT: 100 * MB,
      SPREADSHEET: 100 * MB,
    },
    isPublic: false,
    folder: 'chat',
    download: true,
  },
};

/** Raster images sharp can shrink (GIFs stay as they are: they may move). */
export const RESIZABLE = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/heic',
]);

export const KIND_NAMES: Record<FileKind, string> = {
  IMAGE: 'images',
  PDF: 'PDFs',
  VIDEO: 'videos',
  DOCUMENT: 'Word files',
  SPREADSHEET: 'Excel files',
  AUDIO: 'audio',
};

/** "images (10 MB), PDFs (20 MB)" */
export function describeAllowed(rule: PurposeRule): string {
  return (Object.entries(rule.maxBytes) as [FileKind, number][])
    .map(([kind, max]) => `${KIND_NAMES[kind]} (${max / MB} MB)`)
    .join(', ');
}
