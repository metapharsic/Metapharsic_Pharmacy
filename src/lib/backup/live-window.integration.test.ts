/**
 * @jest-environment node
 */
/**
 * Old bills leave live only after the copy is confirmed, come back exactly as they were, and open
 * accounts never leave. Real PostgreSQL; runs only when TEST_DATABASE_URL is set.
 */
import { mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { gunzipSync, gzipSync } from 'zlib'

import prisma from '@/lib/db/prisma'
import { createSale } from '@/lib/sales/sales-service'

import { deleteMovedRecords, holdOldData, moveOutOldRecords, sha256 } from './live-window'
import {
  archivePlan,
  readTenantArchive,
  restoreTenantArchive,
  writeTenantArchive,
} from './tenant-archive'

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip
const TAG = `ARC${Date.now().toString(36).toUpperCase()}`
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000)

d('30 days on live, older bills in files', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'arc-'))
  const shops: { org: string; branch: string; user: string; product: string; batch: string }[] = []
  let n = 0
  const newFile = () => path.join(dir, `f${n++}.gz`)

  async function shop(i: number) {
    const code = `${TAG}${i}`
    const org = await prisma.organization.create({
      data: { name: code, code, slug: code.toLowerCase(), country: 'India', currency: 'INR' },
    })
    const branch = await prisma.branch.create({
      data: { organizationId: org.id, name: 'B', code, invoicePrefix: 'INV' },
    })
    const user = await prisma.user.create({
      data: {
        name: 'U',
        email: `${code.toLowerCase()}@example.invalid`,
        organizationId: org.id,
        branchId: branch.id,
        password: 'SECRET-HASH',
        totpSecret: 'SECRET-TOTP',
      },
    })
    const product = await prisma.product.create({
      data: {
        organizationId: org.id,
        name: 'Tab',
        sku: code,
        mrp: 100,
        gstRate: 12,
        cgstRate: 6,
        sgstRate: 6,
        unitOfMeasure: 'Strip',
        createdById: user.id,
      },
    })
    const batch = await prisma.batch.create({
      data: {
        productId: product.id,
        branchId: branch.id,
        batchNumber: 'B1',
        expiryDate: new Date('2030-01-01'),
        purchasePrice: 60,
        mrp: 100,
        quantity: 1000,
      },
    })
    await prisma.inventory.create({
      data: {
        productId: product.id,
        branchId: branch.id,
        totalQuantity: 1000,
        availableQuantity: 1000,
      },
    })
    shops.push({
      org: org.id,
      branch: branch.id,
      user: user.id,
      product: product.id,
      batch: batch.id,
    })
  }
  /** A real bill from the sales service, then dated back. */
  async function bill(s: (typeof shops)[0], age: number) {
    const sale = await createSale(
      {
        branchId: s.branch,
        items: [{ productId: s.product, quantity: 2 }],
        payments: [{ method: 'CASH', amount: 224 }],
      },
      { id: s.user, branchId: s.branch, permissions: [] }
    )
    const at = daysAgo(age)
    await prisma.$executeRaw`UPDATE sales SET "saleDate" = ${at}, "createdAt" = ${at}, "updatedAt" = ${at} WHERE id = ${sale.id}`
    await prisma.$executeRaw`UPDATE payments SET "createdAt" = ${at} WHERE "saleId" = ${sale.id}`
    await prisma.$executeRaw`UPDATE inventory_movements SET "createdAt" = ${at} WHERE "referenceId" = ${sale.id}`
    await prisma.$executeRaw`UPDATE audit_logs SET "createdAt" = ${at} WHERE "entityId" = ${sale.id}`
    await prisma.$executeRaw`UPDATE einvoice_documents SET status = 'NOT_REQUIRED' WHERE "saleId" = ${sale.id}`
    return sale.id
  }
  /** Every archived row of a shop as text, so any changed digit shows. */
  async function snapshot(org: string) {
    const out: Record<string, string[]> = {}
    for (const t of archivePlan().filter((x) => x.model !== 'OrganizationSetting')) {
      const extra = t.model === 'AuditLog' ? ` AND t.action NOT LIKE 'TENANT_DATA%'` : ''
      const r = await prisma.$queryRawUnsafe<{ j: string }[]>(
        `SELECT row_to_json(t)::text AS j FROM "${t.table}" t WHERE ${t.where}${extra} ORDER BY t."${t.pk}"`,
        org
      )
      if (r.length) out[t.table] = r.map((x) => x.j)
    }
    return out
  }
  const live = (ids: string[]) => prisma.sale.count({ where: { id: { in: ids } } })

  beforeAll(async () => {
    await shop(1)
    await shop(2)
  })
  afterEach(async () => {
    await prisma.organizationSetting.deleteMany({
      where: { organizationId: { in: shops.map((s) => s.org) } },
    })
  })
  afterAll(async () => {
    rmSync(dir, { recursive: true, force: true })
    for (const s of shops) {
      for (const t of archivePlan().reverse())
        await prisma.$executeRawUnsafe(`DELETE FROM "${t.table}" t WHERE ${t.where}`, s.org)
    }
    await prisma.$disconnect()
  })

  it('moves an old bill out and brings it back exactly, without touching stock or the other shop', async () => {
    const [a, b] = shops
    const old = await bill(a, 45)
    const recent = await bill(a, 5)
    const other = await bill(b, 45)
    const before = await snapshot(a.org)
    const otherBefore = await snapshot(b.org)
    expect(before.transaction_tax_lines ?? before.gst_transactions).toBeTruthy()

    const file = newFile()
    const info = await moveOutOldRecords(prisma, a.org, file)
    expect(info).toMatchObject({ kind: 'MOVED', rows: { sales: 1, sale_items: 1, payments: 1 } })
    expect(await snapshot(a.org)).toEqual(before)

    await expect(
      deleteMovedRecords(prisma, a.org, file, 'f'.repeat(64), { apply: true })
    ).rejects.toThrow('not the same')
    const hash = await sha256(file)
    expect((await deleteMovedRecords(prisma, a.org, file, hash)).sales).toBe(1)
    expect(await live([old])).toBe(1) // trial run
    await deleteMovedRecords(prisma, a.org, file, hash, { apply: true })
    expect([await live([old]), await live([recent, other])]).toEqual([0, 2])
    expect(await prisma.gstTransaction.count({ where: { referenceId: old } })).toBe(0)
    const stock = await prisma.inventory.findFirstOrThrow({ where: { productId: a.product } })

    // Another month asked: nothing. The right days: everything.
    const range = (from: number, to: number) => ({
      organizationId: a.org,
      from: daysAgo(from),
      to: daysAgo(to),
    })
    await restoreTenantArchive(prisma, file, { ...range(90, 60), apply: true })
    expect(await live([old])).toBe(0)
    await restoreTenantArchive(prisma, file, range(46, 44))
    expect(await live([old])).toBe(0) // trial run
    const r = await restoreTenantArchive(prisma, file, { ...range(46, 44), apply: true })
    expect(r.reduce((x, y) => x + y.notRestored, 0)).toBe(0)
    expect(await snapshot(a.org)).toEqual(before)
    expect(await prisma.inventory.findFirstOrThrow({ where: { productId: a.product } })).toEqual(
      stock
    )
    expect(await snapshot(b.org)).toEqual(otherBefore)
  })

  it('keeps bills that are unpaid, changed lately, in the H1 register or with an open credit note', async () => {
    const [a] = shops
    const unpaid = await bill(a, 50)
    await prisma.$executeRaw`UPDATE sales SET "balanceDue" = 10 WHERE id = ${unpaid}`
    const touched = await bill(a, 50)
    await prisma.$executeRaw`UPDATE sales SET "updatedAt" = now() WHERE id = ${touched}`
    const h1 = await bill(a, 50)
    const doctor = await prisma.doctor.create({
      data: { organizationId: a.org, name: 'D', registrationNo: TAG },
    })
    await prisma.scheduleH1Register.create({
      data: {
        saleId: h1,
        productId: a.product,
        batchId: a.batch,
        patientName: 'P',
        patientAddress: 'A',
        doctorName: 'D',
        doctorRegNo: doctor.registrationNo,
        medicineName: 'M',
        batchNumber: 'B1',
        quantityGiven: 1,
        createdById: a.user,
      },
    })
    const credit = await bill(a, 50)
    const ret = await prisma.saleReturn.create({
      data: {
        returnNumber: TAG,
        saleId: credit,
        reason: 'x',
        totalAmount: 5,
        status: 'CREDITED',
        createdAt: daysAgo(49),
      },
    })
    await prisma.creditNote.create({
      data: { noteNumber: TAG, saleReturnId: ret.id, amount: 5, createdAt: daysAgo(49) },
    })
    const done = await bill(a, 50)
    const ids = [unpaid, touched, h1, credit, done]

    const file = newFile()
    await moveOutOldRecords(prisma, a.org, file)
    await deleteMovedRecords(prisma, a.org, file, await sha256(file), { apply: true })
    expect(
      (await prisma.sale.findMany({ where: { id: { in: ids } } })).map((s) => s.id).sort()
    ).toEqual(ids.slice(0, 4).sort())
  })

  it('a bill that changed after the file was written stays on live', async () => {
    const [a] = shops
    const id = await bill(a, 40)
    const file = newFile()
    await moveOutOldRecords(prisma, a.org, file)
    await prisma.sale.update({ where: { id }, data: { notes: 'changed' } })
    await deleteMovedRecords(prisma, a.org, file, await sha256(file), { apply: true })
    expect(await live([id])).toBe(1)
  })

  it('deletes nothing when part of a bill is not in the file, or while restored data is held', async () => {
    const [a] = shops
    const id = await bill(a, 40)
    const file = newFile()
    await moveOutOldRecords(prisma, a.org, file)
    await holdOldData(prisma, a.org, 30)
    await expect(
      deleteMovedRecords(prisma, a.org, file, await sha256(file), { apply: true })
    ).rejects.toThrow('stays on live')
    await prisma.organizationSetting.deleteMany({ where: { organizationId: a.org } })
    const late = await prisma.payment.create({
      data: { saleId: id, method: 'CASH', amount: 1, createdAt: daysAgo(35) },
    })
    await expect(
      deleteMovedRecords(prisma, a.org, file, await sha256(file), { apply: true })
    ).rejects.toThrow('not in the file')
    expect(await live([id])).toBe(1)
    await prisma.payment.delete({ where: { id: late.id } })
  })

  it('refuses under 30 days, a cut file, a damaged file and another shop', async () => {
    const [a, b] = shops
    await expect(moveOutOldRecords(prisma, a.org, newFile(), 29)).rejects.toThrow('30')
    const file = newFile()
    await writeTenantArchive(prisma, a.org, file)
    await expect(
      restoreTenantArchive(prisma, file, { organizationId: b.org, apply: true })
    ).rejects.toThrow('not of the chosen shop')
    await expect(
      deleteMovedRecords(prisma, a.org, file, await sha256(file), { apply: true })
    ).rejects.toThrow('moved records')
    const text = gunzipSync(readFileSync(file)).toString()
    const noEnd = newFile()
    writeFileSync(noEnd, gzipSync(text.split('\n').slice(0, -2).join('\n')))
    await expect(readTenantArchive(noEnd)).rejects.toThrow('cut short')
    truncateSync(file, 200)
    await expect(readTenantArchive(file)).rejects.toThrow()
  })

  it('full file: no sign-in secrets, deleted rows come back, live edits stay', async () => {
    const [a] = shops
    const id = await bill(a, 1)
    const file = newFile()
    await writeTenantArchive(prisma, a.org, file)
    expect(gunzipSync(readFileSync(file)).toString()).not.toContain('SECRET')
    await prisma.gstTransaction.deleteMany({ where: { referenceId: id } })
    await prisma.product.update({ where: { id: a.product }, data: { mrp: 123 } })
    const items = await prisma.saleItem.findMany({ where: { saleId: id } })
    await prisma.saleItem.deleteMany({ where: { saleId: id } })
    await prisma.user.update({ where: { id: a.user }, data: { isActive: false } })
    await restoreTenantArchive(prisma, file, { organizationId: a.org, apply: true })
    expect(await prisma.saleItem.findMany({ where: { saleId: id } })).toEqual(items)
    expect(Number((await prisma.product.findUniqueOrThrow({ where: { id: a.product } })).mrp)).toBe(
      123
    )
    expect(await prisma.user.findUniqueOrThrow({ where: { id: a.user } })).toMatchObject({
      isActive: false,
      password: 'SECRET-HASH',
    })
  })
})
