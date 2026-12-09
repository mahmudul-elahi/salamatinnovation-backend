export const WEBHOOKS_QUEUE = 'webhooks';

/** One delivery to one endpoint; the job id is the delivery id. */
export interface WebhookJob {
  deliveryId: string;
}

/** About 15 minutes of retries: 30 s, 1, 2, 4 and 8 minutes. */
export const DELIVERY_JOB_OPTIONS = {
  attempts: 6,
  backoff: { type: 'exponential', delay: 30_000 },
  removeOnComplete: true,
  removeOnFail: true,
} as const;

/** Deliveries that failed every retry, in a row, before an endpoint stops. */
export const MAX_CONSECUTIVE_FAILURES = 20;

/** Deliveries are kept this long, then deleted. */
export const DELIVERY_RETENTION_DAYS = 30;
