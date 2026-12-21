/**
 * Phase 4 — what a printed invoice needs beyond the sale itself: the seller's registered legal
 * entity (name, tax no., CR/PAN, licence), the country pack, and the e-invoice status/QR.
 */
import prisma from '@/lib/db/prisma'
import { COUNTRY_EINVOICE_NOTE, describeEInvoice } from '@/lib/einvoice/einvoice-service'
import { decimalsForCurrency } from '@/lib/tax/tax-engine'

export interface CountryInvoicePack {
  countryCode: string
  bilingual: boolean
  titleEn: string
  titleAr: string | null
  taxIdLabelEn: string
  taxIdLabelAr: string | null
  regNoLabelEn: string
  regNoLabelAr: string | null
}

const PACKS: Record<string, Omit<CountryInvoicePack, 'titleEn' | 'titleAr'> & { b2c: [string, string | null]; b2b: [string, string | null] }> = {
  IN: { countryCode: 'IN', bilingual: false, b2c: ['TAX INVOICE', null], b2b: ['TAX INVOICE', null], taxIdLabelEn: 'GSTIN', taxIdLabelAr: null, regNoLabelEn: 'PAN', regNoLabelAr: null },
  SA: { countryCode: 'SA', bilingual: true, b2c: ['SIMPLIFIED TAX INVOICE', 'فاتورة ضريبية مبسطة'], b2b: ['TAX INVOICE', 'فاتورة ضريبية'], taxIdLabelEn: 'VAT No.', taxIdLabelAr: 'الرقم الضريبي', regNoLabelEn: 'CR No.', regNoLabelAr: 'السجل التجاري' },
  OM: { countryCode: 'OM', bilingual: true, b2c: ['TAX INVOICE', 'فاتورة ضريبية'], b2b: ['TAX INVOICE', 'فاتورة ضريبية'], taxIdLabelEn: 'VATIN', taxIdLabelAr: 'رقم التعريف الضريبي', regNoLabelEn: 'CR No.', regNoLabelAr: 'السجل التجاري' },
  BH: { countryCode: 'BH', bilingual: true, b2c: ['TAX INVOICE', 'فاتورة ضريبية'], b2b: ['TAX INVOICE', 'فاتورة ضريبية'], taxIdLabelEn: 'VAT Account No.', taxIdLabelAr: 'رقم حساب ضريبة القيمة المضافة', regNoLabelEn: 'CR No.', regNoLabelAr: 'السجل التجاري' },
}

export function invoicePack(countryCode: string, isB2B: boolean): CountryInvoicePack {
  const p = PACKS[countryCode] ?? PACKS.IN
  const [titleEn, titleAr] = isB2B ? p.b2b : p.b2c
  return {
    countryCode: p.countryCode,
    bilingual: p.bilingual,
    titleEn,
    titleAr,
    taxIdLabelEn: p.taxIdLabelEn,
    taxIdLabelAr: p.taxIdLabelAr,
    regNoLabelEn: p.regNoLabelEn,
    regNoLabelAr: p.regNoLabelAr,
  }
}

export async function getInvoiceDocument(saleId: string) {
  const sale = await prisma.sale.findUnique({
    where: { id: saleId },
    select: {
      id: true,
      currency: true,
      legalEntity: true,
      customer: { select: { gstin: true } },
      branch: { select: { legalEntity: true, gstin: true, dlNumber: true } },
    },
  })
  if (!sale) return null
  const le = sale.legalEntity ?? sale.branch.legalEntity
  const countryCode = le?.countryCode ?? 'IN'
  const currency = sale.currency || le?.currency || 'INR'
  const doc = await prisma.eInvoiceDocument.findUnique({
    where: { docType_sourceId: { docType: 'INVOICE', sourceId: sale.id } },
  })
  const isB2B = Boolean(sale.customer?.gstin)
  const pack = invoicePack(countryCode, isB2B)
  const seller = {
    legalName: le?.legalName ?? null,
    taxId: le?.taxId ?? sale.branch.gstin ?? null,
    businessRegNo: le?.businessRegNo ?? null,
    licenceNo: le?.licenceNo ?? sale.branch.dlNumber ?? null,
    address: le?.address ?? null,
  }
  const missing: string[] = []
  if (!seller.legalName) missing.push('legal name')
  if (countryCode !== 'IN' && !seller.taxId) missing.push(pack.taxIdLabelEn)
  if (countryCode !== 'IN' && !seller.businessRegNo) missing.push(pack.regNoLabelEn)
  return {
    countryCode,
    currency,
    decimals: decimalsForCurrency(currency),
    pack,
    seller,
    missing,
    eInvoice: describeEInvoice(doc),
    eInvoiceNote: COUNTRY_EINVOICE_NOTE[countryCode] ?? null,
  }
}

export type InvoiceDocument = NonNullable<Awaited<ReturnType<typeof getInvoiceDocument>>>
