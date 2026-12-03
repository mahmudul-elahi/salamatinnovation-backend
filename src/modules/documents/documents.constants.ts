export const DOCUMENTS_QUEUE = 'documents';
export const DOCUMENT_GENERATE_JOB = 'generate';

export interface DocumentJobData {
  documentJobId: string;
}

/** How long a finished document can be downloaded. */
export const DOCUMENT_TTL_HOURS = 24;

/** Documents one person may have waiting or running at once. */
export const MAX_ACTIVE_PER_USER = 5;

/** A job running longer than this is taken as lost (a worker died). */
export const STALE_RUNNING_MINUTES = 60;

/** Emitted when a document is ready; step 10 notifies the requester. */
export const DOCUMENT_READY_EVENT = 'document.ready';
export const DOCUMENT_FAILED_EVENT = 'document.failed';

export interface DocumentFinishedEvent {
  documentJobId: string;
  kind: string;
  requestedById: string;
  error?: string;
}
