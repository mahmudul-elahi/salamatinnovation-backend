import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { syncPermissionCatalog } from '../src/modules/roles/permission-catalog.js';
import { seedSuperAdmin } from './seeds/super-admin.seed.js';
import { seedDemoRoles } from './seeds/roles.seed.js';
import { seedBranches } from './seeds/branches.seed.js';
import { seedEmployeeStatuses, seedOrgUnits } from './seeds/org-units.seed.js';
import { seedEmployees } from './seeds/employees.seed.js';
import { sealIdNumbers } from './seeds/seal-id-numbers.seed.js';
import { seedCashPaymentMethod } from './seeds/payment-methods.seed.js';
import { seedGeo } from './seeds/geo.seed.js';
import { seedCatalog } from './seeds/catalog.seed.js';
import { seedProductContent } from './seeds/product-content.seed.js';
import { seedInventory } from './seeds/inventory.seed.js';
import { seedChartOfAccounts } from './seeds/accounting.seed.js';
import { seedFinance } from './seeds/finance.seed.js';
import { seedPromotions } from './seeds/promotions.seed.js';
import { seedPurchases } from './seeds/purchases.seed.js';
import { seedAfterSales } from './seeds/after-sales.seed.js';
import { seedSales } from './seeds/sales.seed.js';
import { seedDelivery, seedTelesaleResults } from './seeds/delivery.seed.js';
import { seedOrderOptions, seedOrders } from './seeds/orders.seed.js';
import { seedClosing } from './seeds/closing.seed.js';
import { seedCms } from './seeds/cms.seed.js';
import { seedAttendance } from './seeds/attendance.seed.js';
import { seedHr } from './seeds/hr.seed.js';
import { seedPayroll } from './seeds/payroll.seed.js';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('[SEED] DATABASE_URL is not set.');
  process.exit(1);
}

const isProduction = process.env.NODE_ENV === 'production';

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

async function main() {
  console.log('[SEED] Starting database seeding...');

  // Order respects foreign keys: permissions -> super admin -> roles ->
  // branches -> departments/designations -> employees -> catalog. The permission catalog and the super admin are needed
  // everywhere, production included (the app also syncs permissions on boot).
  console.log('[SEED] Syncing the permission catalog...');
  await syncPermissionCatalog(prisma);
  await seedSuperAdmin(prisma, { isProduction });
  const statuses = await seedEmployeeStatuses(prisma);
  await seedCashPaymentMethod(prisma);
  await seedChartOfAccounts(prisma);
  await seedGeo(prisma);
  await seedOrderOptions(prisma);
  await seedTelesaleResults(prisma);
  // Data upkeep that production needs too.
  await sealIdNumbers(prisma);

  // Demo roles, branches and accounts have well-known passwords: never in
  // production, where the super admin creates them through the API.
  if (isProduction) {
    console.log(
      '[WARN] NODE_ENV=production: skipping demo roles, branches and employees.',
    );
  } else {
    const roles = await seedDemoRoles(prisma);
    const branches = await seedBranches(prisma);
    const orgUnits = await seedOrgUnits(prisma, statuses);
    await seedEmployees(prisma, roles, branches, orgUnits);
    await seedCatalog(prisma);
    await seedProductContent(prisma);
    await seedInventory(prisma);
    await seedFinance(prisma);
    await seedPurchases(prisma);
    await seedSales(prisma);
    await seedAfterSales(prisma);
    await seedOrders(prisma);
    await seedDelivery(prisma);
    await seedPromotions(prisma);
    await seedCms(prisma);
    await seedClosing(prisma);
    await seedAttendance(prisma);
    await seedHr(prisma);
    await seedPayroll(prisma);
  }

  console.log('[SEED] Database seeding completed successfully.');
}

main()
  .catch((e) => {
    console.error('[SEED] Database seeding failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
