import { Injectable } from '@nestjs/common';
import { DocumentType, Prisma } from '@prisma/client';
import { COMPANY_SETTINGS } from '../settings/definitions/company.settings.js';
import { SettingsService } from '../settings/settings.service.js';
import { formatDocumentNumber } from './document-types.js';

export interface DocumentNumber {
  /** The sequence value, e.g. 123 (store it to sort and search by). */
  value: number;
  /** As printed, e.g. "PS-000123". */
  number: string;
}

/**
 * Hands out document numbers (PS-000123…). One company-wide series per kind
 * of document, as in Laravel.
 *
 * Call `next()` inside the transaction that saves the document, as late as
 * possible: the sequence row stays locked until it commits, so two sales
 * never get the same number, a rolled-back sale gives its number back (no
 * gaps), and other sales wait for this one's commit.
 * Laravel's `MAX(number) + 1 … lockForUpdate` did the same job with a
 * table scan and lock waits on every sale.
 */
@Injectable()
export class DocumentSequenceService {
  constructor(private readonly settings: SettingsService) {}

  /**
   * Locks these series now, in one order, for a transaction that will take
   * numbers from several. Payments take theirs and then a journal number;
   * a document that posts first and pays after would do it the other way
   * round and could deadlock with them, so it locks the payment series
   * before it posts anything.
   */
  async lock(
    tx: Prisma.TransactionClient,
    docTypes: DocumentType[],
  ): Promise<void> {
    for (const docType of [...docTypes].sort((a, b) => a.localeCompare(b))) {
      await tx.$executeRaw`
        INSERT INTO document_sequences ("docType", "lastValue", "updatedAt")
        VALUES (${docType}::"DocumentType", 0, now())
        ON CONFLICT ("docType")
        DO UPDATE SET "lastValue" = document_sequences."lastValue"`;
    }
  }

  async next(
    tx: Prisma.TransactionClient,
    docType: DocumentType,
    date: Date = new Date(),
  ): Promise<DocumentNumber> {
    // Read first, through the transaction: the sequence row stays locked
    // from the INSERT until commit, so nothing else should happen after it.
    const { timeZone } = await this.settings.get(COMPANY_SETTINGS, {}, tx);
    const [{ lastValue }] = await tx.$queryRaw<{ lastValue: number }[]>`
      INSERT INTO document_sequences ("docType", "lastValue", "updatedAt")
      VALUES (${docType}::"DocumentType", 1, now())
      ON CONFLICT ("docType")
      DO UPDATE SET "lastValue" = document_sequences."lastValue" + 1,
                    "updatedAt" = now()
      RETURNING "lastValue"`;
    return {
      value: lastValue,
      number: formatDocumentNumber(docType, lastValue, date, timeZone),
    };
  }
}
