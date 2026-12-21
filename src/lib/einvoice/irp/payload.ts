/**
 * India IRP e-invoice JSON (schema version 1.1, NIC). Built from the posted sale and its tax lines.
 * E-invoicing applies to B2B supplies of taxpayers above the Rs 5 crore AATO threshold; B2C
 * pharmacy sales are not reported.
 */
export interface IrpParty {
  gstin: string
  legalName: string
  address: string
  location: string
  pincode: string
  stateCode: string // 2 digits
}

export interface IrpLine {
  description: string
  hsn: string
  quantity: number
  unitPrice: number // before discount, excluding tax
  discount: number
  taxableAmount: number
  gstRate: number
  igst: number
  cgst: number
  sgst: number
}

export interface IrpInvoiceInput {
  docType: 'INV' | 'CRN'
  number: string
  date: Date
  seller: IrpParty
  buyer: IrpParty & { placeOfSupply: string }
  lines: IrpLine[]
  roundOff: number
  total: number
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const dmy = (d: Date) =>
  `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`

export function validateIrpInput(i: IrpInvoiceInput): string[] {
  const e: string[] = []
  const gstin = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
  if (!gstin.test(i.seller.gstin)) e.push('Seller GSTIN is missing or invalid')
  if (!gstin.test(i.buyer.gstin)) e.push('Buyer GSTIN is missing or invalid (e-invoice is for B2B sales)')
  if (i.number.length > 16) e.push('Invoice number must be 16 characters or fewer for the IRP')
  if (!/^[A-Za-z0-9/-]+$/.test(i.number)) e.push('Invoice number may contain only letters, digits, / and -')
  for (const [who, p] of [['Seller', i.seller], ['Buyer', i.buyer]] as const) {
    if (!/^[1-9][0-9]{5}$/.test(p.pincode)) e.push(`${who} PIN code is missing`)
    if ((p.location || '').trim().length < 3) e.push(`${who} city/location is missing`)
    if ((p.address || '').trim().length < 1) e.push(`${who} address is missing`)
    if ((p.legalName || '').trim().length < 3) e.push(`${who} legal name is missing`)
  }
  if (!i.lines.length) e.push('Invoice has no lines')
  return e
}

export function buildIrpPayload(i: IrpInvoiceInput) {
  const items = i.lines.map((l, idx) => {
    const totAmt = r2(l.unitPrice * l.quantity)
    const ass = r2(l.taxableAmount)
    return {
      SlNo: String(idx + 1),
      PrdDesc: l.description.slice(0, 300),
      IsServc: 'N',
      HsnCd: l.hsn || '3004',
      Qty: l.quantity,
      Unit: 'NOS',
      UnitPrice: r2(l.unitPrice),
      TotAmt: totAmt,
      Discount: r2(totAmt - ass),
      AssAmt: ass,
      GstRt: l.gstRate,
      IgstAmt: r2(l.igst),
      CgstAmt: r2(l.cgst),
      SgstAmt: r2(l.sgst),
      TotItemVal: r2(ass + l.igst + l.cgst + l.sgst),
    }
  })
  const sum = (k: 'AssAmt' | 'IgstAmt' | 'CgstAmt' | 'SgstAmt') => r2(items.reduce((s, it) => s + it[k], 0))
  const party = (p: IrpParty) => ({
    Gstin: p.gstin,
    LglNm: p.legalName.slice(0, 100),
    Addr1: p.address.slice(0, 100),
    Loc: p.location.slice(0, 50),
    Pin: Number(p.pincode),
    Stcd: p.stateCode,
  })
  return {
    Version: '1.1',
    TranDtls: { TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N', IgstOnIntra: 'N' },
    DocDtls: { Typ: i.docType, No: i.number, Dt: dmy(i.date) },
    SellerDtls: party(i.seller),
    BuyerDtls: { ...party(i.buyer), Pos: i.buyer.placeOfSupply },
    ItemList: items,
    ValDtls: {
      AssVal: sum('AssAmt'),
      CgstVal: sum('CgstAmt'),
      SgstVal: sum('SgstAmt'),
      IgstVal: sum('IgstAmt'),
      Discount: 0,
      RndOffAmt: r2(i.roundOff),
      TotInvVal: r2(i.total),
    },
  }
}
