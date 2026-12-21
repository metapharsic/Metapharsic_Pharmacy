/**
 * Idempotent SaaS control-plane sync (countries, apps, plans, legal entities,
 * versioned tax rules, FX pegs, backfills). Safe to run on every start:
 * `npm run db:sync-saas` (the MPharm launcher runs it after a schema change).
 * Unlike `npm run db:seed` it creates no demo users, products or sales.
 */
import fs from 'fs'
import path from 'path'

import { PrismaClient } from '@prisma/client'

import { seedSaasControlPlane } from './seeds/organization'
import { seedTaxRules } from './seeds/tax-rules'

for (const file of ['.env', '.env.local']) {
  const p = path.resolve(process.cwd(), file)
  if (!fs.existsSync(p)) continue
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([^#\s]+?)=(.*)$/)
    if (!m) continue
    let val = m[2].trim()
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1)
    process.env[m[1].trim()] = val
  }
}

const prisma = new PrismaClient()

async function main() {
  console.log('🌐 Syncing SaaS control plane...')
  await seedSaasControlPlane(prisma)
  console.log('🧾 Syncing tax rules and FX pegs...')
  await seedTaxRules(prisma)
  console.log('✅ SaaS sync done')
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => void prisma.$disconnect())
