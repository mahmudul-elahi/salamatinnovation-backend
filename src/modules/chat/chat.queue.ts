export const CHAT_QUEUE = 'chat';

export type ChatJob =
  /** A Meta webhook call, saved in webhook_events. */
  | { kind: 'webhook'; eventId: string }
  /** An agent's reply, to send. */
  | { kind: 'send'; messageId: string }
  /** Inbound media, to keep in the file store. */
  | { kind: 'media'; messageId: string }
  /** Blue ticks for a WhatsApp message. */
  | { kind: 'read'; externalId: string };
