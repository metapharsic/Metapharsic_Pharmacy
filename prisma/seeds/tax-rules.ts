import { Prisma, type PrismaClient } from '@prisma/client'

/**
 * Phase 2 tax engine seed (roadmap §3.3, IMPLEMENTATION_BASELINE §15).
 * Country tax profiles move from TypeScript into versioned TaxRule rows.
 *
 * Every rule ships with approvedBy = null: a qualified local reviewer must sign
 * it off (D22) before a country goes live. Rates below follow the published law
 * as of Dec 2026; verify locally before launch.
 */

type Comp = { code: 'CGST' | 'SGST' | 'IGST' | 'VAT'; rate: number }
interface RuleSeed {
  countryCode: string
  regime: 'GST' | 'VAT'
  taxCategory: string
  rate: number
  intra: Comp[]
  inter?: Comp[]
  effectiveFrom: string
  effectiveTo?: string
  version: number
  source: string
}

const GST_START = '2017-07-01'

function gst(rate: number, from = GST_START, version = 1, source = 'CGST/IGST Act 2017, rate notifications'): RuleSeed {
  const half = rate / 2
  return {
    countryCode: 'IN',
    regime: 'GST',
    taxCategory: `GST_${rate}`,
    rate,
    intra: rate ? [{ code: 'CGST', rate: half }, { code: 'SGST', rate: half }] : [],
    inter: rate ? [{ code: 'IGST', rate }] : [],
    effectiveFrom: from,
    version,
    source,
  }
}

function vat(
  countryCode: string,
  taxCategory: string,
  rate: number,
  effectiveFrom: string,
  source: string,
  version = 1,
  effectiveTo?: string
): RuleSeed {
  return {
    countryCode,
    regime: 'VAT',
    taxCategory,
    rate,
    intra: rate ? [{ code: 'VAT', rate }] : [],
    effectiveFrom,
    effectiveTo,
    version,
    source,
  }
}

export const TAX_RULE_SEEDS: RuleSeed[] = [
  // India — GST slabs. The product's GST rate picks the slab; place of supply picks CGST+SGST or IGST.
  gst(0),
  gst(5),
  gst(12),
  gst(18),
  gst(28),
  gst(40, '2025-09-22', 1, 'GST Council 56th meeting (GST 2.0), effective 22 Sep 2025'),
  { countryCode: 'IN', regime: 'GST', taxCategory: 'GST_EXEMPT', rate: 0, intra: [], inter: [], effectiveFrom: GST_START, version: 1, source: 'Exempt supplies (Notification 2/2017-CT(Rate))' },

  // Oman — VAT from 16 Apr 2021. Human medicines and medical goods zero-rated.
  vat('OM', 'VAT_STANDARD', 5, '2021-04-16', 'Oman VAT Law (Royal Decree 121/2020)'),
  vat('OM', 'VAT_ZERO', 0, '2021-04-16', 'Oman VAT Law Art. 54: medicines and medical goods'),
  vat('OM', 'VAT_EXEMPT', 0, '2021-04-16', 'Oman VAT Law: exempt supplies'),

  // Bahrain — 5% from 1 Jan 2019, 10% from 1 Jan 2022. Medicines zero-rated.
  vat('BH', 'VAT_STANDARD', 5, '2019-01-01', 'Bahrain VAT Law (Decree-Law 48/2018)', 1, '2022-01-01'),
  vat('BH', 'VAT_STANDARD', 10, '2022-01-01', 'Bahrain Decree-Law 33/2021 (rate to 10%)', 2),
  vat('BH', 'VAT_ZERO', 0, '2019-01-01', 'Bahrain VAT Law: medicines and medical equipment'),
  vat('BH', 'VAT_EXEMPT', 0, '2019-01-01', 'Bahrain VAT Law: exempt supplies'),

  // Saudi Arabia — 5% from 1 Jan 2018, 15% from 1 Jul 2020. Qualifying medicines zero-rated.
  vat('SA', 'VAT_STANDARD', 5, '2018-01-01', 'KSA VAT Law (Royal Decree M/113)', 1, '2020-07-01'),
  vat('SA', 'VAT_STANDARD', 15, '2020-07-01', 'KSA Royal Order A/638 (rate to 15%)', 2),
  vat('SA', 'VAT_ZERO', 0, '2018-01-01', 'KSA VAT Implementing Regulations Art. 33: qualifying medicines'),
  vat('SA', 'VAT_EXEMPT', 0, '2018-01-01', 'KSA VAT: exempt supplies'),
]

// GCC currencies are pegged to the US dollar (1 USD = rate).
const FX_PEGS = [
  { fromCurrency: 'USD', toCurrency: 'OMR', rate: 0.3845, source: 'Central Bank of Oman USD peg' },
  { fromCurrency: 'USD', toCurrency: 'BHD', rate: 0.376, source: 'Central Bank of Bahrain USD peg' },
  { fromCurrency: 'USD', toCurrency: 'SAR', rate: 3.75, source: 'Saudi Central Bank USD peg' },
]

export async function seedTaxRules(prisma: PrismaClient) {
  let rules = 0
  for (const r of TAX_RULE_SEEDS) {
    const data = {
      regime: r.regime,
      rate: new Prisma.Decimal(r.rate),
      components: { intra: r.intra, ...(r.inter ? { inter: r.inter } : {}) },
      effectiveFrom: new Date(`${r.effectiveFrom}T00:00:00Z`),
      effectiveTo: r.effectiveTo ? new Date(`${r.effectiveTo}T00:00:00Z`) : null,
      source: r.source,
    }
    await prisma.taxRule.upsert({
      where: { countryCode_taxCategory_version: { countryCode: r.countryCode, taxCategory: r.taxCategory, version: r.version } },
      // Never rewrite a rule that may already be stamped on transactions; only fill missing source.
      update: { source: r.source },
      create: { countryCode: r.countryCode, taxCategory: r.taxCategory, version: r.version, ...data },
    })
    rules++
  }

  const pegDate = new Date('2017-01-01T00:00:00Z')
  for (const fx of FX_PEGS) {
    await prisma.fxRate.upsert({
      where: { fromCurrency_toCurrency_rateDate: { fromCurrency: fx.fromCurrency, toCurrency: fx.toCurrency, rateDate: pegDate } },
      update: {},
      create: { ...fx, rate: new Prisma.Decimal(fx.rate), rateDate: pegDate },
    })
  }

  // Backfill: currency + legal entity on existing sales, purchases and vouchers.
  const backfilled = {
    sales: await prisma.$executeRawUnsafe(`
      UPDATE sales s SET "legalEntityId" = b."legalEntityId", currency = le.currency
        FROM branches b JOIN legal_entities le ON le.id = b."legalEntityId"
       WHERE s."branchId" = b.id AND s."legalEntityId" IS NULL`),
    purchases: await prisma.$executeRawUnsafe(`
      UPDATE purchases p SET "legalEntityId" = b."legalEntityId", currency = le.currency
        FROM branches b JOIN legal_entities le ON le.id = b."legalEntityId"
       WHERE p."branchId" = b.id AND p."legalEntityId" IS NULL`),
    vouchers: await prisma.$executeRawUnsafe(`
      UPDATE vouchers v SET legal_entity_id = b."legalEntityId", currency = le.currency
        FROM branches b JOIN legal_entities le ON le.id = b."legalEntityId"
       WHERE v.branch_id = b.id AND v.legal_entity_id IS NULL`),
  }

  // Backfill: tax lines for historical sales from the legacy GST columns (once per sale).
  const legacyLines = await prisma.$executeRawUnsafe(`
    INSERT INTO transaction_tax_lines
      (id, "organizationId", "branchId", "legalEntityId", "txnType", "txnId", "txnDate", "lineNo",
       "productId", component, "taxableAmount", rate, amount, currency, "taxCategory", "createdAt")
    SELECT 'legacy_' || md5(si.id || c.code), b."organizationId", s."branchId", s."legalEntityId",
           'SALE', s.id, s."saleDate",
           dense_rank() OVER (PARTITION BY s.id ORDER BY si.id)::int,
           si."productId", c.code, si."totalAmount" - si."taxAmount", c.pct,
           round(si."taxAmount" * c.pct / si."taxPercent", 3), COALESCE(s.currency, 'INR'), 'LEGACY', now()
      FROM sale_items si
      JOIN sales s ON s.id = si."saleId"
      JOIN branches b ON b.id = s."branchId"
      CROSS JOIN LATERAL (VALUES ('CGST', si."cgstPercent"), ('SGST', si."sgstPercent"), ('IGST', si."igstPercent")) AS c(code, pct)
     WHERE c.pct > 0 AND si."taxPercent" > 0
       AND NOT EXISTS (SELECT 1 FROM transaction_tax_lines t WHERE t."txnType" = 'SALE' AND t."txnId" = s.id AND t."taxCategory" IS DISTINCT FROM 'LEGACY')
    ON CONFLICT (id) DO NOTHING`)

  console.log(
    `  ✓ ${rules} tax rules (IN GST, OM/BH/SA VAT, versioned), ${FX_PEGS.length} FX pegs; backfilled ` +
      `${backfilled.sales} sales, ${backfilled.purchases} purchases, ${backfilled.vouchers} vouchers, ${legacyLines} legacy tax lines`
  )
}
