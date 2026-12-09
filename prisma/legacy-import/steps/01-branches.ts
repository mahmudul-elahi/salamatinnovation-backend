import { BranchType } from '@prisma/client';
import { date, text, type ImportStep } from '../lib/context.js';

interface Tenant {
  id: number;
  name: string;
  slug: string;
  is_ecommerce: number;
  status: string;
  created_at: Date | null;
}

/** Laravel tenants: shops are STORE branches, online stores ONLINE ones. */
export const branchesStep: ImportStep = {
  name: 'branches',
  description: 'tenants → branches',
  async run({ prisma, legacy, ids, report }) {
    const tenants = await legacy.rows<Tenant>(
      'SELECT * FROM tenants ORDER BY id',
    );
    for (const t of tenants) {
      if (await ids.get('tenants', t.id)) {
        report.count('branches (already imported)');
        continue;
      }
      const slug = t.slug.toLowerCase().slice(0, 50);
      const code = slug
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '-')
        .slice(0, 20);
      // A branch made by hand with the same slug or code is taken over.
      const existing = await prisma.branch.findFirst({
        where: { OR: [{ slug }, { code }] },
      });
      const branch =
        existing ??
        (await prisma.branch.create({
          data: {
            code,
            slug,
            name: text(t.name, 191) ?? code,
            type: t.is_ecommerce ? BranchType.ONLINE : BranchType.STORE,
            timezone: 'Asia/Dhaka',
            isActive: t.status === 'active',
            createdAt: date(t.created_at) ?? undefined,
          },
        }));
      if (existing) {
        report.problem(
          'Branch already existed: matched by slug or code',
          `${t.name} → ${existing.code}`,
        );
      }
      await ids.set('tenants', t.id, branch.id);
      report.count('branches');
    }
  },
};
