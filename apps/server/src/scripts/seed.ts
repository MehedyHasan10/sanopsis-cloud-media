/**
 * Idempotent seed: default plan and (optionally) a super administrator.
 *   SEED_ADMIN_EMAIL=admin@example.com SEED_ADMIN_PASSWORD='…' node dist/scripts/seed.js
 * Re-running updates the admin's role/password and never duplicates data.
 */
import 'reflect-metadata';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { loadConfig } from '../config/config';
import { assertPasswordStrength, hashPassword } from '../modules/auth/passwords';
import { slugify } from '../modules/organizations/organizations.service';

const GIB = 1024 ** 3;

async function main(): Promise<void> {
  const config = loadConfig();
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: config.DATABASE_URL }) });
  try {
    const plan = await prisma.plan.upsert({
      where: { code: 'standard' },
      create: {
        code: 'standard',
        name: 'Standard',
        description: 'Default plan for self-hosted organizations',
        storageQuotaBytes: BigInt(100 * GIB),
        bandwidthQuotaBytes: 0n,
        maxProjects: 20,
        maxMembers: 50,
        maxFileSizeBytes: BigInt(Math.min(config.MAX_UPLOAD_BYTES, 2 * GIB)),
        features: { ai: true, video: true, documents: true, customDomains: true },
        isDefault: true,
      },
      update: {},
    });
    if (!(await prisma.plan.findFirst({ where: { isDefault: true, id: { not: plan.id } } }))) {
      await prisma.plan.update({ where: { id: plan.id }, data: { isDefault: true } });
    }
    console.log(`Plan "${plan.code}" ready`);

    const email = config.SEED_ADMIN_EMAIL?.toLowerCase();
    if (!email) {
      console.log('SEED_ADMIN_EMAIL not set: skipping super administrator');
      return;
    }
    if (!config.SEED_ADMIN_PASSWORD) throw new Error('SEED_ADMIN_PASSWORD is required with SEED_ADMIN_EMAIL');
    assertPasswordStrength(config.SEED_ADMIN_PASSWORD, email);
    const passwordHash = await hashPassword(config.SEED_ADMIN_PASSWORD);
    const user = await prisma.user.upsert({
      where: { email },
      create: { email, name: 'Administrator', passwordHash, platformRole: 'SUPER_ADMIN', emailVerifiedAt: new Date(), passwordChangedAt: new Date() },
      update: { platformRole: 'SUPER_ADMIN', passwordHash, emailVerifiedAt: new Date(), suspendedAt: null, lockedUntil: null, failedLoginCount: 0 },
    });
    if (!(await prisma.membership.findFirst({ where: { userId: user.id } }))) {
      let slug = slugify(email.split('@')[0]!);
      while (await prisma.organization.findUnique({ where: { slug } })) slug = `${slugify(email.split('@')[0]!, 40)}-${Math.random().toString(36).slice(2, 6)}`;
      await prisma.organization.create({ data: { name: 'Administration', slug, planId: plan.id, memberships: { create: { userId: user.id, role: 'OWNER' } } } });
    }
    await prisma.auditLog.create({ data: { category: 'ADMIN', action: 'admin.seeded', targetType: 'user', targetId: user.id, actorEmail: 'seed', metadata: { email } } });
    console.log(`Super administrator ${email} ready`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
