/** Where browsers connect: `io(origin, { path: REALTIME_PATH, transports: ['websocket'] })`. */
export const REALTIME_PATH = '/api/realtime';

/** Redis channel prefix shared by the socket server's adapter and the emitter. */
export const REALTIME_REDIS_KEY = 'socket.io';

/** Rooms every socket joins when it connects. */
export const Rooms = {
  /** Every socket of one person (all their tabs and devices). */
  user: (userId: string) => `user:${userId}`,
  /** The sockets of one login session; ending the session disconnects them. */
  session: (sessionId: string) => `session:${sessionId}`,
  /** People assigned to the branch. */
  branch: (branchId: string) => `branch:${branchId}`,
  /** People who work in every branch (super admin, branches:access_all). */
  allBranches: 'branches:all',
  /** People who may see the chat inbox (chat:read). */
  chatInbox: 'chat:inbox',
} as const;

/** Events the server sends. The frontend listens for these names. */
export const RealtimeEvent = {
  /** A new notification (the NotificationDto). */
  NotificationNew: 'notification.new',
  /** Notifications were read in another tab: `{ ids | all, unreadCount }`. */
  NotificationsRead: 'notifications.read',
  /** A document job moved on: `{ id, kind, status, progress }`. */
  DocumentUpdated: 'document.updated',
  /** A chat message came in or was sent: `{ conversation, message }`. */
  ChatMessageNew: 'chat.message.new',
  /** A sent message was delivered, read or failed: `{ conversationId, message }`. */
  ChatMessageStatus: 'chat.message.status',
  /** A conversation was assigned, closed, labelled…: `{ conversation }`. */
  ChatConversationUpdated: 'chat.conversation.updated',
} as const;

export type RealtimeEventName =
  (typeof RealtimeEvent)[keyof typeof RealtimeEvent];
