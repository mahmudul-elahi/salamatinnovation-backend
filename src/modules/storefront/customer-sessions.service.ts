import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service.js';
import type { Customer } from './customer.js';

const SESSION_TTL_MS = 60 * 24 * 60 * 60_000;

const hashOf = (token: string) =>
  createHash('sha256').update(token).digest('hex');

/** Sign-in tokens: random, only their hash is stored. */
@Injectable()
export class CustomerSessions {
  constructor(private readonly prisma: PrismaService) {}

  async open(accountId: string): Promise<{ token: string; expiresAt: Date }> {
    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
    await this.prisma.$transaction([
      this.prisma.customerSession.deleteMany({
        where: { expiresAt: { lt: now } },
      }),
      this.prisma.customerSession.create({
        data: { accountId, tokenHash: hashOf(token), expiresAt },
      }),
      this.prisma.customerAccount.update({
        where: { id: accountId },
        data: { lastLoginAt: now },
      }),
    ]);
    return { token, expiresAt };
  }

  async find(token: string): Promise<Customer | null> {
    const session = await this.prisma.customerSession.findUnique({
      where: { tokenHash: hashOf(token) },
      include: { account: true },
    });
    if (!session?.account.isActive || session.expiresAt < new Date()) {
      return null;
    }
    return { ...session.account, sessionId: session.id };
  }

  async close(id: string): Promise<void> {
    await this.prisma.customerSession.deleteMany({ where: { id } });
  }
}
