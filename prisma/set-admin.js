// Create or update the ADMIN dashboard account (password is hashed here).
// Usage:  node prisma/set-admin.js <email> <newPassword> [name]
// Examples:
//   node prisma/set-admin.js admin@driverdost.com NewStrongPass#123      (change password)
//   node prisma/set-admin.js newadmin@company.com Pass#123 "Ops Admin"    (create new admin)
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../src/utils/password.js';

const [email, password, name] = process.argv.slice(2);
if (!email || !password) {
  console.error('Usage: node prisma/set-admin.js <email> <newPassword> [name]');
  process.exit(1);
}

const prisma = new PrismaClient();

async function main() {
  const admin = await prisma.user.upsert({
    where: { email },
    // Unlike seed.js, this intentionally SETS the password (that's the whole point).
    update: { role: 'ADMIN', passwordHash: hashPassword(password), ...(name ? { name } : {}) },
    create: {
      email,
      name: name || 'Admin',
      role: 'ADMIN',
      provider: 'PASSWORD',
      passwordHash: hashPassword(password),
    },
  });
  console.log(`✔ Admin set → ${admin.email} (role: ${admin.role})`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
