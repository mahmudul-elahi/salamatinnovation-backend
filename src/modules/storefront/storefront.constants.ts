/** Public forms and lookups by a guessable number. */
export const PUBLIC_THROTTLE = { default: { limit: 10, ttl: 60_000 } };

/** Counting a visitor's views: more often than a form is sent. */
export const VIEW_THROTTLE = { default: { limit: 60, ttl: 60_000 } };
