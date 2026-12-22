/**
 * Delete the plain-text passwords that older versions kept in system_settings.
 * Nothing reads them any more; users keep their current password.
 *
 *   npx tsx scripts/purge-credential-vault.ts            count only, changes nothing
 *   npx tsx scripts/purge-credential-vault.ts --confirm  delete them
 */
import { prisma } from '../src/lib/db/prisma'

const where = { category: { in: ['SUPERADMIN_CREDENTIAL_VAULT', 'CREDENTIAL_VAULT'] } }

async function main() {
  const found = await prisma.systemSetting.count({ where })
  if (!process.argv.includes('--confirm')) {
    console.log(`${found} stored plain-text password(s) found. Run again with --confirm to delete them.`)
    return
  }
  const { count } = await prisma.systemSetting.deleteMany({ where })
  console.log(`${count} stored plain-text password(s) deleted.`)
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => void prisma.$disconnect())
