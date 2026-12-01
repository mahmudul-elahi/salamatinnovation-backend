import { PrismaClient } from '@prisma/client';

export const DEMO_BRANCHES = [
  {
    code: 'GUL-01',
    name: 'Gulshan Branch',
    address: 'House 12, Road 45, Gulshan-2, Dhaka 1212',
    phone: '+8801700000101',
    email: 'gulshan@salamatinnovation.com',
    timezone: 'Asia/Dhaka',
  },
  {
    code: 'DHN-01',
    name: 'Dhanmondi Branch',
    address: 'House 27, Road 8, Dhanmondi, Dhaka 1205',
    phone: '+8801700000102',
    email: 'dhanmondi@salamatinnovation.com',
    timezone: 'Asia/Dhaka',
  },
  {
    code: 'CTG-01',
    name: 'Chattogram Branch',
    address: '115 Agrabad Commercial Area, Chattogram 4100',
    phone: '+8801700000103',
    email: 'chattogram@salamatinnovation.com',
    timezone: 'Asia/Dhaka',
  },
] as const;

export type DemoBranchCode = (typeof DEMO_BRANCHES)[number]['code'];
export type SeededBranches = Record<DemoBranchCode, { id: string }>;

/** Idempotent: upserts the demo branches by code. */
export async function seedBranches(
  prisma: PrismaClient,
): Promise<SeededBranches> {
  console.log('[SEED] Seeding branches...');

  const branches = {} as SeededBranches;
  for (const { code, ...data } of DEMO_BRANCHES) {
    branches[code] = await prisma.branch.upsert({
      where: { code },
      update: data,
      create: { code, ...data },
    });
    console.log(`[SEED] Branch seeded: ${code} (${data.name})`);
  }
  return branches;
}
