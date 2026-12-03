import { PrismaClient } from '@prisma/client';
import { SecretBox } from '../../src/infrastructure/crypto/secret-box.js';

/**
 * Encrypts NID and TIN numbers stored before they were sealed (step 06), so
 * no plain-text number stays in the database. Idempotent: sealed values are
 * left alone. Uses the same keys as the API (ENCRYPTION_KEY, JWT_SECRET).
 */
export async function sealIdNumbers(prisma: PrismaClient): Promise<void> {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    console.warn('[SEED] JWT_SECRET is not set: NID/TIN numbers not sealed.');
    return;
  }
  const box = new SecretBox({
    get: (key: string) =>
      ({
        JWT_SECRET: secret,
        ENCRYPTION_KEY: process.env.ENCRYPTION_KEY || undefined,
        NODE_ENV: process.env.NODE_ENV,
      })[key],
  } as never);

  const rows = await prisma.employeePersonal.findMany({
    where: { OR: [{ nidNo: { not: null } }, { tinNo: { not: null } }] },
    select: { employeeId: true, nidNo: true, tinNo: true },
  });
  let sealed = 0;
  for (const row of rows) {
    const nidNo =
      row.nidNo && !SecretBox.isSealed(row.nidNo) ? box.seal(row.nidNo) : null;
    const tinNo =
      row.tinNo && !SecretBox.isSealed(row.tinNo) ? box.seal(row.tinNo) : null;
    if (!nidNo && !tinNo) continue;
    await prisma.employeePersonal.update({
      where: { employeeId: row.employeeId },
      data: { ...(nidNo && { nidNo }), ...(tinNo && { tinNo }) },
    });
    sealed++;
  }
  if (sealed > 0) {
    console.log(`[SEED] Sealed NID/TIN numbers of ${sealed} employee(s).`);
  }
}
