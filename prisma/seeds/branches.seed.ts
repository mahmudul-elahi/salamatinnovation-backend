import { type BranchType, PrismaClient } from '@prisma/client';

interface BranchSeed {
  code: string;
  name: string;
  type?: BranchType;
  /** Defaults to the code in lower case. */
  slug?: string;
  address?: string;
  phone?: string;
  email?: string;
  timezone: string;
}

/**
 * Demo shops, a warehouse, and the two online stores (Salamat and Tekzo)
 * whose content the e-commerce screens edit, keyed by their slugs.
 */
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
  {
    code: 'WH-01',
    name: 'Central Warehouse',
    type: 'WAREHOUSE',
    address: 'Tejgaon Industrial Area, Dhaka 1208',
    timezone: 'Asia/Dhaka',
  },
  {
    code: 'SAL-WEB',
    name: 'Salamat Online Store',
    type: 'ONLINE',
    slug: 'salamat',
    email: 'online@salamatinnovation.com',
    timezone: 'Asia/Dhaka',
  },
  {
    code: 'TKZ-WEB',
    name: 'Tekzo Online Store',
    type: 'ONLINE',
    slug: 'tekzo',
    email: 'online@tekzo.com.bd',
    timezone: 'Asia/Dhaka',
  },
] as const satisfies readonly BranchSeed[];

export type DemoBranchCode = (typeof DEMO_BRANCHES)[number]['code'];
export type SeededBranches = Record<DemoBranchCode, { id: string }>;

/** Idempotent: upserts the demo branches by code. */
export async function seedBranches(
  prisma: PrismaClient,
): Promise<SeededBranches> {
  console.log('[SEED] Seeding branches...');

  const branches = {} as SeededBranches;
  for (const seed of DEMO_BRANCHES as readonly BranchSeed[]) {
    const { code, ...rest } = seed;
    const data = { ...rest, slug: seed.slug ?? code.toLowerCase() };
    branches[code as DemoBranchCode] = await prisma.branch.upsert({
      where: { code },
      update: data,
      create: { code, ...data },
    });
    console.log(`[SEED] Branch seeded: ${code} (${data.name})`);
  }
  return branches;
}
