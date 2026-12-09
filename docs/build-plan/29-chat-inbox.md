# Step 29: Chat inbox (WhatsApp, Messenger, Instagram)

**Status:** ✅ Done (2026-12-09) · **Depends on:** 10, 11

## What exists
- `src/modules/chat/`: `meta.ts` (signature check, payload parsing for the three channels, the 24-hour window, previews; pure, unit-tested), `meta-graph.client.ts` (Graph API: send text, media and templates, read receipts, media download, profiles, templates), `chat.service.ts` (conversations, agent actions, messages, inbound handling), `chat-meta.service.ts` (webhook, sending, media, read receipts), `chat-setup.service.ts` (teams, labels, templates), `chat.controllers.ts`, the `chat` queue (`chat.processor.ts` in `ChatWorkerModule`).
- `prisma/schema/chat.prisma`, migration `20261220100000_chat_inbox` (also adds file kind `AUDIO` and file purpose `CHAT_ATTACHMENT`).
- Meta accounts in the `chat` settings group (`GET/PATCH /api/settings/chat`, tokens and app secrets encrypted), not in `.env`.
- Tests: `test/unit/modules/chat/meta.spec.ts`, `test/chat.e2e-spec.ts` (Meta faked).
- The design below is the original plan; where they differ, the code and this part are right.

| Endpoint | Permission |
|---|---|
| `GET /api/chat/conversations?status=&channel=&assignee=me\|unassigned\|{userId}&teamId=&labelId=&priority=&unread=&search=` (with tab `counts`), `GET /:id`, `GET /:id/messages?before=`, `GET /:id/assignments`, `POST /:id/read` | `chat:read` |
| `POST /:id/messages`, `POST /:id/{claim,reassign,unassign,close,reopen}`, `PATCH /:id/{priority,contact}`, `PUT /:id/labels` | `chat:reply` (+ `contacts:read` to link a contact) |
| `POST /:id/{assign,assign-team}` | `chat:manage` |
| `GET /api/chat/teams`, `GET /api/chat/labels`, `GET /api/chat/whatsapp-templates` | `chat:read` |
| `POST /api/chat/labels` | `chat:reply` |
| `POST/PATCH/DELETE /api/chat/teams`, `PATCH/DELETE /api/chat/labels/:id`, `POST /api/chat/whatsapp-templates/sync` | `chat:manage` |
| `GET/POST /api/webhooks/meta` | public (verify token / `X-Hub-Signature-256`) |
| `GET/PATCH /api/settings/chat` | `settings:read`, `settings:write` |

## Decisions
- ⚠️ Owner decision (2026-12-09): **build it now and test against a faked Meta**; the real Meta app's IDs, tokens and secrets go into the chat settings later.
- **Three permissions instead of Laravel's 20:** `chat:read`, `chat:reply` (act on your own conversations), `chat:manage` (Laravel's "app admin": act on any, assign, teams, label edits, template sync). Store Manager gets all three in the seed.
- **One socket room**, `chat:inbox`, joined on connect with `chat:read`; events `chat.message.new { conversation, message }`, `chat.message.status { conversationId, message }`, `chat.conversation.updated { conversation }`. Everyone with `chat:read` may open any conversation, so per-conversation rooms add nothing.
- **Inbound media is kept** in the file store (`CHAT_ATTACHMENT`, private, signed links), WhatsApp voice notes included (new file kind `AUDIO`). Messenger / Instagram links are kept as a fallback until the copy is made.
- **Agents send files** they uploaded (`POST /api/chat/attachments`, multipart, 16 MB, `chat:reply`) or media-library files; Meta fetches them by a signed link.
- **Webhook calls are saved** in `webhook_events` (provider `meta`, keyed by a hash of the body) and handled by the `chat` queue; a message id seen before is ignored, so retries and duplicates count once. Statuses never step back (a late "delivered" after "read").
- **New conversations never link a contact** (as Laravel); `PATCH /:id/contact` does. Messenger / Instagram names fall back to "Messenger User #123456" when Meta refuses the profile (most apps since 2022).
- **Added:** `unassign`, `POST /:id/read` (unread to 0 and WhatsApp blue ticks), first-response time, label edit/delete, `replyWindowEndsAt`/`canReply` on each conversation.
- **Not built yet** (⭐ in the plan): canned replies, round-robin auto-assign, "create order from chat". Laravel's chat history is brought over in step 30.

## Goal
One shared inbox for WhatsApp, Facebook Messenger and Instagram DMs: receive messages through one Meta webhook, reply (with templates outside WhatsApp's 24-hour window), assign to agents and teams, label, prioritise, close and reopen, and link a conversation to a contact. Everything updates live.

## Laravel code to read
- `Services/Chat/ChatService.php`: `findOrCreateConversation`, `attachContact`, `storeInboundMessage`, `updateMessageStatus`, `authorizeReply`, **`isWithinSessionWindow` (last customer message < 24 h ago)**, `sendMessage`, `claim`, `assign`, `reassign`, `close`, `reopen`, `assignTeam`, `setPriority`, `syncLabels`, `logAssignment`, `normalizePhone`
- `Pos/Chat/MetaWebhookController.php`: **one callback URL for all three products** (`GET webhooks/meta` verify token; `POST webhooks/meta` with `X-Hub-Signature-256` check; `handleWhatsApp`, `handleMessenger`, `handleInstagram`; fetches the sender's profile)
- `Pos/Chat/{ChatConversationController, ChatMessageController, ChatLabelController, TeamController}.php`, `Pos/WhatsApp/WhatsAppTemplateController.php` (`whatsapp-templates`, `sync`), `Filters/Pos/Chat/ChatConversationFilter.php`
- `Services/{WhatsApp/WhatsAppCloudApiService, Messenger/MessengerApiService, Instagram/InstagramApiService}.php`; jobs `SendWhatsAppMessageJob`, `SendMessengerMessageJob`, `SendInstagramMessageJob`, `FetchWhatsAppInboundMediaJob`
- Events `Events/Chat/{ChatMessageReceived, ChatMessageStatusUpdated, ChatConversationAssigned}` on private channels `chat-inbox` and `chat-conversation.{id}` (`routes/channels.php`)
- Tables:
  - `chat_conversations` (`channel, contact_id, tenant_id, external_id, profile_name, assigned_agent_id, assigned_team_id, status, priority, last_message_at, last_customer_message_at, unread_count`)
  - `chat_messages`, `chat_labels`, `chat_conversation_label`, `chat_conversation_assignments`, `teams` + `team_user` (chat teams), `whatsapp_templates`
  - The `whatsapp_*` tables are the same tables under their old names, later renamed to `chat_*`.
- Permissions group `chat` (20)

## Laravel behaviour to match
1. **Inbound:** find or create the conversation by (channel, external id), store the message, download media in the background, update the unread count and last-message times, broadcast it.
2. **Status updates** (sent, delivered, read, failed with errors) from Meta are stored and broadcast.
3. **Reply:** only the assigned agent (or a manager) can reply (`authorizeReply`). WhatsApp free text only within 24 hours of the customer's last message; otherwise a template is needed. Sending is queued per channel.
4. **Conversation actions:** claim, assign agent, reassign, assign team, close, reopen, priority, labels (sync), attach contact. Every assignment is logged.
5. **Teams** CRUD with members; **labels** list/create; **WhatsApp templates** list + sync from Meta.

## NestJS design
```prisma
model ChatConversation { id String @id @default(uuid())  channel ChatChannel /// WHATSAPP, MESSENGER, INSTAGRAM
  externalId String  profileName String?  contactId String?  branchId String?  assignedAgentId String?  assignedTeamId String?  status ChatStatus /// OPEN, CLOSED (+ Laravel values)
  priority String?  lastMessageAt DateTime?  lastCustomerMessageAt DateTime?  unreadCount Int @default(0)  firstResponseAt DateTime? /// ⭐ SLA
  labels ChatConversationLabel[]  @@unique([channel, externalId])  @@index([status, assignedAgentId])  @@map("chat_conversations") }
model ChatMessage { id String @id @default(uuid())  conversationId String  direction String /// IN, OUT
  externalId String? @unique  type String  text String?  fileId String?  templateName String?  status String  errors Json?  senderId String?  createdAt DateTime @default(now())  @@index([conversationId, createdAt])  @@map("chat_messages") }
model ChatTeam { id String @id @default(uuid())  name String @unique  members ChatTeamMember[]  @@map("chat_teams") }
model ChatTeamMember { teamId String  userId String  @@id([teamId, userId])  @@map("chat_team_members") }
model ChatLabel { id String @id @default(uuid())  name String @unique  color String?  @@map("chat_labels") }
model ChatConversationLabel { conversationId String  labelId String  @@id([conversationId, labelId])  @@map("chat_conversation_labels") }
model ChatAssignmentLog { id String @id @default(uuid())  conversationId String  agentId String?  teamId String?  action String  performedBy String?  createdAt DateTime @default(now())  @@map("chat_assignment_logs") }
model WhatsAppTemplate { id String @id @default(uuid())  name String  language String  category String?  status String  components Json  syncedAt DateTime  @@unique([name, language])  @@map("whatsapp_templates") }
```
- **Webhook:** `GET/POST /api/webhooks/meta` (public). Check the signature with the app secret over the raw body (enable `rawBody` in Nest), store a `WebhookEvent` (step 25), process it in the `chat-inbound` queue, and dispatch by `object` (`whatsapp_business_account`, `page`, `instagram`). The URL stays the same for all three products.
- **Outbound:** the `chat-outbound` queue with retries; one client class per channel; media is uploaded from `FilesService`.
- **Realtime:** step 10 gateway. Rooms `chat:inbox` (needs `chat:read`) and `chat:conversation:{id}`. Events `chat.message.received`, `chat.message.status`, `chat.conversation.assigned`. The Vue app switches from Laravel Echo to `socket.io-client` (step 30).
- ⭐ Improvements: canned replies, first-response time, round-robin auto-assign within a team (setting), "create order from chat" shortcut (prefills step 25).
- The unused Laravel AI tables (`agent_conversations`, `agent_conversation_messages`) are not ported. ⭐ Optional later: AI reply suggestions with `@nestjs/ai`.

| Endpoint | Permission | Laravel |
|---|---|---|
| `GET /api/chat/conversations?status=&assignee=&teamId=&labelId=&channel=&search=`, `GET /:id` | `chat:view_conversations` | `chat-conversations`, `chat-conversations/{id}` |
| `GET /api/chat/conversations/:id/messages`, `POST …/messages` | `chat:view_messages`, `chat:send_messages` | `{id}/messages` GET/POST |
| `POST …/:id/{claim,assign,reassign,assign-team,close,reopen}`, `PATCH …/:id/{priority,contact}`, `PUT …/:id/labels` | one permission each (as Laravel) | same actions |
| `/api/chat/teams` CRUD | `chat:manage_teams` | `chat-teams*` |
| `GET/POST /api/chat/labels` | `chat:manage_labels` | `chat-labels` |
| `GET /api/chat/whatsapp-templates`, `POST …/sync` | `chat:templates` | `whatsapp-templates`, `whatsapp-templates/sync` |
| `GET/POST /api/webhooks/meta` | public (verify token / signature) | `webhooks/meta` |

## Tests
- Unit: signature check; 24-hour window; phone normalisation; payload parsing for all three channels (saved real payloads).
- E2e (Meta mocked): an inbound WhatsApp message reaches a socket client in `chat:inbox`; a reply outside 24 h without a template → 422; a non-assigned agent can't reply; the same webhook twice → one message.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (23)

- [x] `GET /api/admin/pos/chat-conversations` (ChatConversationController@index)
- [x] `GET /api/admin/pos/chat-conversations/{chat_conversation}` (ChatConversationController@show)
- [x] `POST /api/admin/pos/chat-conversations/{chat_conversation}/assign` (ChatConversationController@assign)
- [x] `POST /api/admin/pos/chat-conversations/{chat_conversation}/assign-team` (ChatConversationController@assignTeam)
- [x] `PATCH /api/admin/pos/chat-conversations/{chat_conversation}/attach-contact` (ChatConversationController@attachContact)
- [x] `POST /api/admin/pos/chat-conversations/{chat_conversation}/claim` (ChatConversationController@claim)
- [x] `POST /api/admin/pos/chat-conversations/{chat_conversation}/close` (ChatConversationController@close)
- [x] `PUT /api/admin/pos/chat-conversations/{chat_conversation}/labels` (ChatConversationController@syncLabels)
- [x] `GET /api/admin/pos/chat-conversations/{chat_conversation}/messages` (ChatConversationController@messages)
- [x] `POST /api/admin/pos/chat-conversations/{chat_conversation}/messages` (ChatMessageController@store)
- [x] `PATCH /api/admin/pos/chat-conversations/{chat_conversation}/priority` (ChatConversationController@updatePriority)
- [x] `POST /api/admin/pos/chat-conversations/{chat_conversation}/reassign` (ChatConversationController@reassign)
- [x] `POST /api/admin/pos/chat-conversations/{chat_conversation}/reopen` (ChatConversationController@reopen)
- [x] `GET /api/admin/pos/chat-labels` (ChatLabelController@index)
- [x] `POST /api/admin/pos/chat-labels` (ChatLabelController@store)
- [x] `GET /api/admin/pos/chat-teams` (TeamController@index)
- [x] `POST /api/admin/pos/chat-teams` (TeamController@store)
- [x] `DELETE /api/admin/pos/chat-teams/{chat_team}` (TeamController@destroy)
- [x] `PUT /api/admin/pos/chat-teams/{chat_team}` (TeamController@update): `PATCH /api/chat/teams/:id`
- [x] `GET /api/admin/pos/whatsapp-templates` (WhatsAppTemplateController@index)
- [x] `POST /api/admin/pos/whatsapp-templates/sync` (WhatsAppTemplateController@sync)
- [x] `GET /api/webhooks/meta` (MetaWebhookController@verify)
- [x] `POST /api/webhooks/meta` (MetaWebhookController@handle)

### Tables (11)

- [x] `chat_conversation_assignments`: Pos/Chat/ChatConversationAssignment
- [x] `chat_conversation_label`
- [x] `chat_conversations`: Pos/Chat/ChatConversation
- [x] `chat_labels`: Pos/Chat/ChatLabel
- [x] `chat_messages`: Pos/Chat/ChatMessage
- [x] `team_user`
- [x] `teams`: Pos/Chat/Team
- [x] `whatsapp_conversation_assignments` (old name, renamed): migrated in step 30
- [x] `whatsapp_conversations` (old name, renamed): migrated in step 30
- [x] `whatsapp_messages` (old name, renamed): migrated in step 30
- [x] `whatsapp_templates`

### Permissions (20)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `assign_chat_conversations` → `chat:assign`
- [x] `assign_team_chat_conversations` → `chat:assign`
- [x] `attach_contact_chat_conversations` → `chat:write`
- [x] `claim_chat_conversations` → `chat:assign`
- [x] `close_chat_conversations` → `chat:close`
- [x] `create_chat_labels` → `chat:write`
- [x] `create_chat_messages` → `chat:write`
- [x] `create_chat_teams` → `chat:write`
- [x] `delete_chat_teams` → `chat:delete`
- [x] `labels_chat_conversations` → `chat:write`
- [x] `priority_chat_conversations` → `chat:write`
- [x] `reassign_chat_conversations` → `chat:assign`
- [x] `reopen_chat_conversations` → `chat:close`
- [x] `sync_whatsapp_templates` → `chat:sync`
- [x] `update_chat_teams` → `chat:write`
- [x] `view_chat_conversations` → `chat:read`
- [x] `view_chat_labels` → `chat:read`
- [x] `view_chat_messages` → `chat:read`
- [x] `view_chat_teams` → `chat:read`
- [x] `view_whatsapp_templates` → `chat:read`

</details>
