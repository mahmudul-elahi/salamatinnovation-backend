import type { DocumentType, PrismaClient } from '@prisma/client';

/**
 * Moves a document series past the numbers imported with it, so the next
 * one the app gives out is new. Never moves it back.
 */
export async function raiseSequence(
  prisma: PrismaClient,
  docType: DocumentType,
  value: number,
): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO document_sequences ("docType", "lastValue", "updatedAt")
    VALUES (${docType}::"DocumentType", ${value}, now())
    ON CONFLICT ("docType") DO UPDATE
      SET "lastValue" = GREATEST(document_sequences."lastValue", EXCLUDED."lastValue"),
          "updatedAt" = now()`;
}

/** The number in "PS-000123" (or a bare "123"); null when there is none. */
export function sequenceNumber(code: string | null | undefined): number | null {
  const m = /(\d+)\s*$/.exec(code ?? '');
  return m ? Number(m[1]) : null;
}
