// Step 30: imports Laravel's data. Usage:
//   LEGACY_DATABASE_URL=mysql://reader:…@host:3306/db \
//     npm run legacy:import -- --step=all | --step=branches,users
// Run the migrations and the seed first. Every step can run again: rows
// already imported are skipped (legacy_id_map).
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { syncPermissionCatalog } from '../../src/modules/roles/permission-catalog.js';
import type { ImportStep } from './lib/context.js';
import { IdMap } from './lib/id-map.js';
import { LegacyDb } from './lib/legacy-db.js';
import { Report } from './lib/report.js';
import { branchesStep } from './steps/01-branches.js';
import { usersRolesStep } from './steps/02-users-roles.js';
import { employeesStep } from './steps/03-employees.js';
import { settingsStep } from './steps/04-settings.js';
import { contactsStep } from './steps/06-contacts.js';
import { catalogStep } from './steps/07-catalog.js';
import { productContentStep } from './steps/08-product-content.js';
import { stockStep } from './steps/09-stock.js';
import { lockStep, openingStep } from './steps/10-opening.js';
import { historyStep } from './steps/11-history.js';
import { moneyStep } from './steps/12-money.js';
import { hrStep } from './steps/13-hr.js';
import { chatStep } from './steps/14-chat.js';
import { afterSalesStep } from './steps/15-after-sales.js';
import { storeStep } from './steps/16-store.js';
import { websiteStep } from './steps/17-website.js';
import { mediaStep } from './steps/18-media.js';

/** In order: each step needs the ones before it. */
export const STEPS: ImportStep[] = [
  branchesStep,
  usersRolesStep,
  employeesStep,
  settingsStep,
  contactsStep,
  catalogStep,
  productContentStep,
  stockStep,
  openingStep,
  historyStep,
  moneyStep,
  hrStep,
  chatStep,
  afterSalesStep,
  storeStep,
  websiteStep,
  mediaStep,
  lockStep,
];

async function main(): Promise<void> {
  const arg = process.argv.find((a) => a.startsWith('--step='))?.slice(7);
  if (!arg) {
    console.log('Usage: npm run legacy:import -- --step=all|<name>[,<name>]\n');
    for (const s of STEPS)
      console.log(`  ${s.name.padEnd(16)} ${s.description}`);
    process.exit(1);
  }
  const wanted = arg === 'all' ? STEPS.map((s) => s.name) : arg.split(',');
  const unknown = wanted.filter((w) => !STEPS.some((s) => s.name === w));
  if (unknown.length) throw new Error(`Unknown step(s): ${unknown.join(', ')}`);

  const legacyUrl = process.env.LEGACY_DATABASE_URL;
  const databaseUrl = process.env.DATABASE_URL;
  if (!legacyUrl || !databaseUrl) {
    throw new Error('Set LEGACY_DATABASE_URL (MySQL) and DATABASE_URL.');
  }
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
  });
  const legacy = await LegacyDb.connect(legacyUrl);
  const report = new Report();
  try {
    await syncPermissionCatalog(prisma);
    const ctx = { prisma, legacy, ids: new IdMap(prisma), report };
    for (const step of STEPS.filter((s) => wanted.includes(s.name))) {
      const started = Date.now();
      console.log(`[IMPORT] ${step.name}: ${step.description}…`);
      await step.run(ctx);
      console.log(
        `[IMPORT] ${step.name} took ${((Date.now() - started) / 1000).toFixed(1)} s`,
      );
    }
  } finally {
    report.print();
    await legacy.close();
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error('[IMPORT] Failed:', err);
  process.exit(1);
});
