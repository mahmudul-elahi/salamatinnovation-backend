import { NestFactory } from '@nestjs/core';
import {
  getDiskToken,
  StorageFileNotFoundError,
  type StorageDisk,
} from '@nestjs/storage';

/** Files read from the database at a time, and asked of the storage at once. */
const PAGE = 500;
const AT_ONCE = 20;

/**
 * Lists files on record whose object is not in the storage bucket (their
 * links answer 404): `npm run build && npm run files:check`. Only reads.
 * Exits with 1 when some are missing.
 */
async function checkFiles() {
  // No queue workers in this short-lived process.
  process.env.APP_ROLE = 'api';
  const [{ AppModule }, { PrismaService }, { FILES_DISK }] = await Promise.all([
    import('./app.module.js'),
    import('./database/prisma.service.js'),
    import('./infrastructure/storage/storage.constants.js'),
  ]);
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  const prisma = app.get(PrismaService);
  const disk = app.get<StorageDisk>(getDiskToken(FILES_DISK));

  let checked = 0;
  let missing = 0;
  let after: string | undefined;
  for (;;) {
    const files = await prisma.file.findMany({
      where: { status: 'READY' },
      select: { id: true, key: true, purpose: true, createdAt: true },
      orderBy: { id: 'asc' },
      take: PAGE,
      ...(after && { cursor: { id: after }, skip: 1 }),
    });
    for (let i = 0; i < files.length; i += AT_ONCE) {
      await Promise.all(
        files.slice(i, i + AT_ONCE).map(async (file) => {
          try {
            await disk.stat(file.key);
          } catch (err) {
            // Anything else (no access, no bucket) is not a missing file.
            if (!(err instanceof StorageFileNotFoundError)) throw err;
            missing++;
            console.log(
              `[MISSING] ${file.id} ${file.purpose} ${file.createdAt.toISOString()} ${file.key}`,
            );
          }
        }),
      );
    }
    checked += files.length;
    if (files.length < PAGE) break;
    after = files.at(-1)!.id;
  }
  await app.close();
  console.log(`[FILES] ${checked} checked, ${missing} missing from storage`);
  process.exitCode = missing > 0 ? 1 : 0;
}

await checkFiles();
