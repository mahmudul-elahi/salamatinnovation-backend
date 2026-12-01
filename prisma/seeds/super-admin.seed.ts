import { PrismaClient } from '@prisma/client';
import { hash } from '@node-rs/bcrypt';

/** Local development only; production must set SUPER_ADMIN_* explicitly. */
const DEV_SUPER_ADMIN = {
  email: 'admin@salamatinnovation.com',
  password: 'Admin@123456',
};

const MIN_PRODUCTION_PASSWORD_LENGTH = 12;

/**
 * Creates the one super admin if none exists yet. Credentials come from
 * SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD (read only by the seed, not by the
 * app); outside production they default to the demo account. Once a super
 * admin exists this does nothing, so changing the variables later has no
 * effect: change the password through the API instead.
 */
export async function seedSuperAdmin(
  prisma: PrismaClient,
  { isProduction }: { isProduction: boolean },
): Promise<void> {
  const existing = await prisma.user.findUnique({
    where: { isSuperAdmin: true },
  });
  if (existing) {
    console.log(`[SEED] Super admin already exists: ${existing.email}`);
    return;
  }

  const email = (
    process.env.SUPER_ADMIN_EMAIL || (isProduction ? '' : DEV_SUPER_ADMIN.email)
  )
    .trim()
    .toLowerCase();
  const password =
    process.env.SUPER_ADMIN_PASSWORD ||
    (isProduction ? '' : DEV_SUPER_ADMIN.password);

  if (!email || !password) {
    console.log(
      '[WARN] No super admin exists. Set SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD and run the seed again.',
    );
    return;
  }
  if (isProduction && password.length < MIN_PRODUCTION_PASSWORD_LENGTH) {
    throw new Error(
      `[SEED] SUPER_ADMIN_PASSWORD must be at least ${MIN_PRODUCTION_PASSWORD_LENGTH} characters in production.`,
    );
  }
  if (await prisma.user.findUnique({ where: { email } })) {
    throw new Error(
      `[SEED] ${email} already belongs to a user who is not the super admin. Choose another SUPER_ADMIN_EMAIL.`,
    );
  }

  await prisma.user.create({
    data: {
      email,
      password: await hash(password),
      name: process.env.SUPER_ADMIN_NAME || 'Super Admin',
      isSuperAdmin: true,
    },
  });
  console.log(`[SEED] Super admin created: ${email}`);
}
