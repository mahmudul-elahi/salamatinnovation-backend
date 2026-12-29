import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DocumentType, type Prisma } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { DocumentSequenceService } from '../../document-sequences/document-sequence.service.js';
import {
  directorAccountId,
  paymentMethodAccountId,
  systemAccountId,
} from './chart.js';
import { assertDayOpen } from './closed-days.js';
import {
  type AccountRef,
  checkBalanced,
  type DraftLine,
  reversalLines,
} from './posting-rules.js';

type Tx = Prisma.TransactionClient;

export interface EntryInput {
  branchId: string;
  /** A DATE column value (midnight UTC). */
  date: Date;
  sourceType: string;
  sourceId?: string | null;
  reference?: string | null;
  memo?: string | null;
  userId: string | null;
  lines: DraftLine[];
}

export interface PostedEntry {
  id: string;
  number: string;
}

/** The day an entry was booked on. */
export async function entryDate(tx: Tx, id: string): Promise<Date> {
  const { date } = await tx.journalEntry.findUniqueOrThrow({
    where: { id },
    select: { date: true },
  });
  return date;
}

/**
 * The only writer of journal entries: every module posts through it. It
 * refuses days the branch has closed, finds the accounts, checks that the lines balance and that each account
 * takes postings, numbers the entry (JV-000123) and copies its branch and
 * date onto the lines. Call it inside the transaction that saves the
 * document the entry belongs to.
 */
@Injectable()
export class PostingService {
  constructor(private readonly sequences: DocumentSequenceService) {}

  async post(tx: Tx, input: EntryInput): Promise<PostedEntry> {
    return this.write(tx, input, null);
  }

  /**
   * Cancels an entry with one that swaps its debits and credits. An entry
   * is reversed once (the database refuses a second reversal).
   */
  async reverse(
    tx: Tx,
    entryId: string,
    input: Omit<EntryInput, 'lines' | 'branchId'>,
  ): Promise<PostedEntry> {
    const original = await tx.journalEntry.findUnique({
      where: { id: entryId },
      include: {
        lines: { orderBy: { sortOrder: 'asc' } },
        reversedBy: { select: { number: true } },
      },
    });
    if (!original) throw new NotFoundException('Journal entry not found.');
    if (original.reversedBy) {
      throw new ConflictException(
        `${original.number} is already reversed by ${original.reversedBy.number}.`,
      );
    }
    if (original.reversalOfId) {
      throw new ConflictException(
        `${original.number} is itself a reversal; post a new entry instead.`,
      );
    }
    const lines = reversalLines(
      original.lines.map((line) => ({
        account: { accountId: line.accountId },
        contactId: line.contactId,
        paymentMethodId: line.paymentMethodId,
        description: line.description,
        debit: new Decimal(line.debit.toString()),
        credit: new Decimal(line.credit.toString()),
      })),
    );
    return this.write(
      tx,
      { ...input, branchId: original.branchId, lines },
      original.id,
    );
  }

  /** Where money paid through this method is: its account, or the director's. */
  async moneyAccount(
    tx: Tx,
    method: { id: string; directorId: string | null },
  ): Promise<AccountRef> {
    return {
      accountId: method.directorId
        ? await directorAccountId(tx, method.directorId)
        : await paymentMethodAccountId(tx, method.id),
    };
  }

  async accountId(tx: Tx, ref: AccountRef): Promise<string> {
    return 'system' in ref ? systemAccountId(tx, ref.system) : ref.accountId;
  }

  private async write(
    tx: Tx,
    input: EntryInput,
    reversalOfId: string | null,
  ): Promise<PostedEntry> {
    checkBalanced(input.lines);
    await assertDayOpen(tx, input.branchId, input.date);
    const ids = await Promise.all(
      input.lines.map((line) => this.accountId(tx, line.account)),
    );
    // A reversal undoes what was posted, even to an account closed since.
    if (!reversalOfId) await this.checkAccounts(tx, ids);
    const { value, number } = await this.sequences.next(
      tx,
      DocumentType.JOURNAL_ENTRY,
    );
    const entry = await tx.journalEntry.create({
      data: {
        number,
        numberValue: value,
        branchId: input.branchId,
        date: input.date,
        sourceType: input.sourceType,
        sourceId: input.sourceId ?? null,
        reference: input.reference ?? null,
        memo: input.memo ?? null,
        reversalOfId,
        createdById: input.userId,
        lines: {
          create: input.lines.map((line, index) => ({
            accountId: ids[index],
            contactId: line.contactId ?? null,
            paymentMethodId: line.paymentMethodId ?? null,
            description: line.description ?? null,
            branchId: input.branchId,
            date: input.date,
            debit: line.debit.toFixed(4),
            credit: line.credit.toFixed(4),
            sortOrder: index + 1,
          })),
        },
      },
      select: { id: true, number: true },
    });
    return entry;
  }

  /** Every account exists, is active and is not a group. */
  private async checkAccounts(tx: Tx, ids: string[]): Promise<void> {
    const unique = [...new Set(ids)];
    const rows = await tx.account.findMany({
      where: { id: { in: unique } },
      select: {
        id: true,
        code: true,
        name: true,
        isActive: true,
        isGroup: true,
      },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const id of unique) {
      const account = byId.get(id);
      if (!account) throw new BadRequestException('Account not found.');
      if (account.isGroup) {
        throw new BadRequestException(
          `${account.code} ${account.name} is a group; post to one of its accounts.`,
        );
      }
      if (!account.isActive) {
        throw new BadRequestException(
          `${account.code} ${account.name} is closed.`,
        );
      }
    }
  }
}
