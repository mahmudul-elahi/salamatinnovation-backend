-- CreateEnum
CREATE TYPE "ChatChannel" AS ENUM ('WHATSAPP', 'MESSENGER', 'INSTAGRAM');

-- CreateEnum
CREATE TYPE "ChatConversationStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "ChatPriority" AS ENUM ('HIGH', 'MEDIUM', 'LOW');

-- CreateEnum
CREATE TYPE "ChatDirection" AS ENUM ('INBOUND', 'OUTBOUND');

-- CreateEnum
CREATE TYPE "ChatMessageType" AS ENUM ('TEXT', 'IMAGE', 'VIDEO', 'AUDIO', 'DOCUMENT', 'STICKER', 'TEMPLATE', 'LOCATION', 'CONTACTS', 'INTERACTIVE', 'REACTION', 'UNSUPPORTED');

-- CreateEnum
CREATE TYPE "ChatMessageStatus" AS ENUM ('RECEIVED', 'QUEUED', 'SENT', 'DELIVERED', 'READ', 'FAILED');

-- CreateEnum
CREATE TYPE "ChatAssignmentAction" AS ENUM ('CLAIMED', 'ASSIGNED', 'REASSIGNED', 'UNASSIGNED', 'TEAM_ASSIGNED', 'CLOSED', 'REOPENED');

-- AlterEnum
ALTER TYPE "FileKind" ADD VALUE 'AUDIO';

-- AlterEnum
ALTER TYPE "FilePurpose" ADD VALUE 'CHAT_ATTACHMENT';

-- CreateTable
CREATE TABLE "chat_conversations" (
    "id" TEXT NOT NULL,
    "channel" "ChatChannel" NOT NULL,
    "externalId" VARCHAR(100) NOT NULL,
    "profileName" VARCHAR(255),
    "profilePictureUrl" VARCHAR(2048),
    "contactId" TEXT,
    "assignedAgentId" TEXT,
    "assignedTeamId" TEXT,
    "status" "ChatConversationStatus" NOT NULL DEFAULT 'OPEN',
    "priority" "ChatPriority",
    "lastMessageAt" TIMESTAMP(3),
    "lastCustomerMessageAt" TIMESTAMP(3),
    "lastMessagePreview" VARCHAR(255),
    "unreadCount" INTEGER NOT NULL DEFAULT 0,
    "firstResponseAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "chat_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_messages" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "direction" "ChatDirection" NOT NULL,
    "externalId" VARCHAR(255),
    "type" "ChatMessageType" NOT NULL,
    "body" TEXT,
    "fileId" TEXT,
    "metaMediaId" VARCHAR(255),
    "mediaUrl" VARCHAR(2048),
    "templateName" VARCHAR(512),
    "templateLanguage" VARCHAR(20),
    "templateParams" JSONB,
    "status" "ChatMessageStatus" NOT NULL,
    "errorCode" VARCHAR(50),
    "errorMessage" VARCHAR(1000),
    "senderId" TEXT,
    "sentAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_teams" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "chat_teams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_team_members" (
    "teamId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "chat_team_members_pkey" PRIMARY KEY ("teamId","userId")
);

-- CreateTable
CREATE TABLE "chat_labels" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "color" VARCHAR(7),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_labels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_conversation_labels" (
    "conversationId" TEXT NOT NULL,
    "labelId" TEXT NOT NULL,

    CONSTRAINT "chat_conversation_labels_pkey" PRIMARY KEY ("conversationId","labelId")
);

-- CreateTable
CREATE TABLE "chat_assignment_logs" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "action" "ChatAssignmentAction" NOT NULL,
    "agentId" TEXT,
    "teamId" TEXT,
    "performedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_assignment_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_templates" (
    "id" TEXT NOT NULL,
    "externalId" VARCHAR(100),
    "name" VARCHAR(512) NOT NULL,
    "language" VARCHAR(20) NOT NULL,
    "category" VARCHAR(50),
    "status" VARCHAR(30) NOT NULL,
    "components" JSONB NOT NULL,
    "syncedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "chat_conversations_status_lastMessageAt_idx" ON "chat_conversations"("status", "lastMessageAt");

-- CreateIndex
CREATE INDEX "chat_conversations_assignedAgentId_status_idx" ON "chat_conversations"("assignedAgentId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "chat_conversations_channel_externalId_key" ON "chat_conversations"("channel", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "chat_messages_externalId_key" ON "chat_messages"("externalId");

-- CreateIndex
CREATE INDEX "chat_messages_conversationId_createdAt_idx" ON "chat_messages"("conversationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "chat_teams_name_key" ON "chat_teams"("name");

-- CreateIndex
CREATE UNIQUE INDEX "chat_labels_name_key" ON "chat_labels"("name");

-- CreateIndex
CREATE INDEX "chat_assignment_logs_conversationId_createdAt_idx" ON "chat_assignment_logs"("conversationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_templates_name_language_key" ON "whatsapp_templates"("name", "language");

-- AddForeignKey
ALTER TABLE "chat_conversations" ADD CONSTRAINT "chat_conversations_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_conversations" ADD CONSTRAINT "chat_conversations_assignedAgentId_fkey" FOREIGN KEY ("assignedAgentId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_conversations" ADD CONSTRAINT "chat_conversations_assignedTeamId_fkey" FOREIGN KEY ("assignedTeamId") REFERENCES "chat_teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "chat_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_team_members" ADD CONSTRAINT "chat_team_members_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "chat_teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_team_members" ADD CONSTRAINT "chat_team_members_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_conversation_labels" ADD CONSTRAINT "chat_conversation_labels_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "chat_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_conversation_labels" ADD CONSTRAINT "chat_conversation_labels_labelId_fkey" FOREIGN KEY ("labelId") REFERENCES "chat_labels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_assignment_logs" ADD CONSTRAINT "chat_assignment_logs_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "chat_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_assignment_logs" ADD CONSTRAINT "chat_assignment_logs_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_assignment_logs" ADD CONSTRAINT "chat_assignment_logs_performedById_fkey" FOREIGN KEY ("performedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

