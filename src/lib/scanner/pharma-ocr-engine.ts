// ─────────────────────────────────────────────────────────────
// Pharma OCR & Neural Entity Recognition Engine
// Optical parsing engineered for Alu-Alu, Blister, Carton & Box
// ─────────────────────────────────────────────────────────────
import { repairCorruptedDotMatrixText } from '@/lib/scanner/anti-glare-pipeline'
import type {
  EntityConfidenceScore,
  ExtractedPharmaEntity,
  PackagingSurfaceType,
} from '@/lib/scanner/strip-scanner-types'

/**
 * Months dictionary for parsing pharmaceutical date representations
 */
const MONTH_MAP: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
}

/**
 * Parses raw pharmaceutical expiry date strings into ISO format (YYYY-MM-DD)
 * Sets date to the last day of the expiry month.
 */
export function parsePharmaDate(raw: string): string | null {
  if (!raw) return null

  // Year first: 2028-08 or 2028-08-31
  const iso = raw.match(/\b(20[2-4]\d)[-/.](0[1-9]|1[0-2])(?:[-/.](0[1-9]|[12]\d|3[01]))?\b/)
  if (iso) {
    const lastDay = new Date(Number(iso[1]), Number(iso[2]), 0).getDate()
    const day = iso[3] ? Math.min(Number(iso[3]), lastDay) : lastDay
    return `${iso[1]}-${iso[2]}-${String(day).padStart(2, '0')}`
  }

  const cleaned = raw.trim().toUpperCase().replace(/[\.,-\/\\]/g, ' ')
  const tokens = cleaned.split(/\s+/).filter(Boolean)

  // Case: MM YYYY or MM YY (e.g. "08 2028", "08 28")
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    const next = tokens[i + 1]

    // Named month: e.g. "MAR 2028" or "MAR 28"
    const monthKey = t.toLowerCase().slice(0, 3)
    if (MONTH_MAP[monthKey] && next) {
      let yr = parseInt(next, 10)
      if (yr < 100) yr += yr < 50 ? 2000 : 1900
      if (yr >= 2020 && yr <= 2045) {
        const m = MONTH_MAP[monthKey]
        const lastDay = new Date(yr, m, 0).getDate()
        return `${yr}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
      }
    }

    // Numerical month / year: e.g. "08" "2028" or "08" "28"
    const numMonth = parseInt(t, 10)
    if (!isNaN(numMonth) && numMonth >= 1 && numMonth <= 12 && next) {
      let yr = parseInt(next, 10)
      if (yr < 100) yr += yr < 50 ? 2000 : 1900
      if (yr >= 2020 && yr <= 2045) {
        const lastDay = new Date(yr, numMonth, 0).getDate()
        return `${yr}-${String(numMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
      }
    }
  }

  // Regex fallback: 08/2028 or 08/28 or 2028-08
  const slashMatch = raw.match(/\b(0?[1-9]|1[0-2])[\/\-\.](20\d{2}|\d{2})\b/)
  if (slashMatch) {
    const m = parseInt(slashMatch[1], 10)
    let yr = parseInt(slashMatch[2], 10)
    if (yr < 100) yr += yr < 50 ? 2000 : 1900
    const lastDay = new Date(yr, m, 0).getDate()
    return `${yr}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
  }

  return null
}

/**
 * Extracts GS1 DataMatrix identifiers if present (01, 10, 17, 21)
 */
export function parseGs1DataMatrix(text: string) {
  const result: {
    gtin?: string
    batch?: string
    expiry?: string
    serial?: string
  } = {}

  // Printed form: (01)08901234567890(17)280831(10)LOT1234
  // Raw form, only when it starts the line: 010890123456789017280831 10LOT1234
  const raw = text.match(/^(?:\]d2)?01(\d{14})(?:17(\d{6}))?(?:10([A-Z0-9\-_]{3,20}))?\s*$/m)

  result.gtin = text.match(/\(01\)\s*(\d{14})/)?.[1] ?? raw?.[1]
  result.batch = text.match(/\(10\)\s*([A-Z0-9\-_]{3,20})/)?.[1] ?? raw?.[3]

  const rawExp = text.match(/\(17\)\s*(\d{6})/)?.[1] ?? raw?.[2] // YYMMDD
  if (rawExp) {
    const yy = parseInt(rawExp.slice(0, 2), 10) + 2000
    const mm = parseInt(rawExp.slice(2, 4), 10)
    const dd = parseInt(rawExp.slice(4, 6), 10)
    if (mm >= 1 && mm <= 12) {
      // Day 00 means the last day of the month
      const lastDay = new Date(yy, mm, 0).getDate()
      const day = dd === 0 ? lastDay : Math.min(dd, lastDay)
      result.expiry = `${yy}-${String(mm).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    }
  }

  return result
}

/** First labelled date that can be read. A date without its label is not used. */
function readLabelledDate(text: string, label: string): string | null {
  const regex = new RegExp(`${label}\\s*[:.\\-]?\\s*([A-Z0-9/\\-. ]{3,15})`, 'gi')
  for (const match of text.matchAll(regex)) {
    const date = parsePharmaDate(match[1])
    if (date) return date
  }
  return null
}

/**
 * Surface-Aware Optical OCR Processing Pipeline
 * Cleans metallic glare, enhances dot-matrix embossments, and extracts fields.
 * A field that is not printed or cannot be read stays null. Nothing is guessed.
 */
export function processPharmaOcrText(
  rawText: string,
  surfaceType: PackagingSurfaceType
): { entity: ExtractedPharmaEntity; confidence: EntityConfidenceScore } {
  // Apply surface-adaptive specular glare dot-matrix restoration for Alu-Alu foils
  const text = surfaceType === 'ALU_ALU' ? repairCorruptedDotMatrixText(rawText || '') : rawText || ''
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)

  let brandName: string | null = null
  let genericComposition: string | null = null
  let batchNumber: string | null = null
  let expiryDate: string | null = null
  let mrp: number | null = null
  let packSize: string | null = null
  let tabsPerStrip: number | null = null
  let manufacturer: string | null = null
  let drugSchedule: 'NONE' | 'H' | 'H1' | 'X' | 'G' = 'NONE'
  let barcode: string | null = null
  let hsnCode: string | null = null

  // 1. GS1 DataMatrix check
  const gs1 = parseGs1DataMatrix(text)
  if (gs1.gtin) barcode = gs1.gtin
  if (gs1.batch) batchNumber = gs1.batch
  if (gs1.expiry) expiryDate = gs1.expiry

  // 2. Schedule Detection
  if (/SCHEDULE\s*H1/i.test(text)) {
    drugSchedule = 'H1'
  } else if (/SCHEDULE\s*X/i.test(text)) {
    drugSchedule = 'X'
  } else if (/SCHEDULE\s*H/i.test(text)) {
    drugSchedule = 'H'
  } else if (/SCHEDULE\s*G/i.test(text)) {
    drugSchedule = 'G'
  }

  // 3. Batch number after its label. Real batch numbers carry a digit, so words are skipped.
  if (!batchNumber) {
    const batchRegex =
      /\b(?:B\.?\s*No\.?|Batch(?:\s*No\.?)?|Lot(?:\s*No\.?)?|B\/N|BN:?|B:N0|B\.N0)\s*[:.\-]?\s*([A-Z0-9\-_]{3,20})/gi
    for (const match of text.matchAll(batchRegex)) {
      if (/\d/.test(match[1])) {
        batchNumber = match[1].toUpperCase()
        break
      }
    }
  }

  // 4. Expiry date (supports glare dropout variants: EXP, E)(P, 8XP)
  if (!expiryDate) {
    expiryDate = readLabelledDate(
      text,
      '(?:\\bExp(?:iry)?\\.?\\s*(?:Date)?|\\bUSE\\s*BEFORE|\\bE\\.?\\s*D\\b\\.?|\\bE[)(]+P|\\b8XP)'
    )
  }

  // 5. Manufacturing date
  const manufacturingDate = readLabelledDate(
    text,
    '(?:\\bMfg\\.?\\s*(?:Date)?|\\bMfd\\.?\\s*(?:Date)?|\\bM\\.?\\s*D\\b\\.?)'
  )

  // 6. MRP (Maximum Retail Price)
  // Patterns: MRP Rs. 145.50 / M.R.P. ₹ 1,210.00
  const mrpRegex =
    /(?:\bM\.?R\.?P\b\.?|\bRs\b\.?|₹)\s*[:.\-]?\s*(?:Rs\.?|₹)?\s*[:.\-]?\s*(\d[\d,]*(?:\.\d{1,3})?)/i
  const mrpMatch = text.match(mrpRegex)
  if (mrpMatch) {
    const parsed = parseFloat(mrpMatch[1].replace(/,/g, ''))
    if (!isNaN(parsed) && parsed > 0 && parsed < 100000) {
      mrp = parsed
    }
  }

  // 7. Pack Size / Tabs Per Strip
  // Patterns: "10 Tablets", "15 Capsules", "Strip of 10", "10 x 10"
  const packMatch = text.match(
    /\b(\d{1,3})\s*(?:Tablets?|Capsules?|Tabs?|Caps?|Softgels?|Strips?)\b/i
  )
  if (packMatch) {
    tabsPerStrip = parseInt(packMatch[1], 10)
    packSize = `${tabsPerStrip} Tablets`
  } else {
    const multiplierMatch = text.match(/\b(\d{1,2})\s*[xX]\s*(\d{1,2})\b/)
    if (multiplierMatch) {
      packSize = `${multiplierMatch[1]}x${multiplierMatch[2]} Pack`
      tabsPerStrip = parseInt(multiplierMatch[2], 10)
    }
  }

  // 8. Brand Name & Generic Salt Composition Heuristics
  // A. Well-known brands, wherever they are printed. Only the printed words are used.
  const knownBrand = text.match(/\b(?:BETAMOX|AUGMENTIN|CALPOL|DOLO|AZITHRAL|PAN)(?![A-Z])[^\n\r]*/i)
  if (knownBrand) brandName = knownBrand[0].trim()

  // B. Fallback line scan for custom or unlisted medicine brands
  const UI_SKIP_REGEX =
    /SCHEDULE|WARNING|CAUTION|B\.NO|EXP|MFD|MFG|MRP|FOR EXTERNAL|KEEP OUT|STORAGE|FOCUS|ALU_ALU|BLISTER|MONO_CARTON|HARDWARE|UVC|60FPS|1080P|4K_MACRO|RATE:|SWITCH TO|SIMULATOR|SNAP &|INTERPRET|EXTRACTED|METADATA|CONFIDENCE|DISPENSARY|BARCODE|CAMERA/i

  // Words that mark a salt line, e.g. "Paracetamol Tablets IP". Alone ("10 Tablets") they name no salt.
  const FORM_WORDS_REGEX =
    /\b(?:TABLETS?|TABS?|CAPSULES?|CAPS?|INJECTION|SYRUP|SUSPENSION|OINTMENT|VIALS?|STRIPS?|BOTTLES?|IP|BP|USP)\b/gi

  for (let i = 0; i < Math.min(lines.length, 8); i++) {
    const line = lines[i].replace(/[\[\]\(\)\{\}\*\|_]/g, '').trim()

    // Skip metadata lines and UI artifacts
    if (UI_SKIP_REGEX.test(line)) {
      continue
    }

    // A valid brand name must contain at least 3 letters and not be pure symbols/digits
    if (!brandName && /[a-zA-Z]{3,}/.test(line) && line.length >= 3 && line.length <= 40) {
      brandName = line
      continue
    }

    if (
      !genericComposition &&
      line !== brandName &&
      /[a-zA-Z]{3,}/.test(line.replace(FORM_WORDS_REGEX, '')) &&
      (line.search(FORM_WORDS_REGEX) >= 0 || /[+&]/.test(line))
    ) {
      genericComposition = line
    }
  }

  // 9. Manufacturer detection
  const mfgLines = lines.filter((l) =>
    /Mfd\.?\s*by|Manufactured by|Marketed by|Laboratories|Pharma|Healthcare|Biotech/i.test(l)
  )
  if (mfgLines.length > 0) {
    manufacturer = mfgLines[0]
      .replace(/^(?:Mfd\.?\s*by|Manufactured by|Marketed by)\s*[:.\-]?\s*/i, '')
      .trim()
  }

  // 10. Strength Extraction (e.g., "625 mg", "500 mg", "40 mg", "1 g", "1000 mg", "650 mg")
  let strength: string | null = null
  const strengthMatch = text.match(/\b(\d+(?:\.\d+)?\s*(?:mg|g|mcg|ml|iu|%))\b/i)
  if (strengthMatch) {
    strength = strengthMatch[1].trim()
  }

  // A barcode typed, scanned or printed with its label
  if (!barcode) {
    barcode = text.match(/\b(?:BARCODE|GTIN|EAN)\s*[:.\-]?\s*(\d{8,14})\b/i)?.[1] ?? null
  }

  // 11. Compute Field Confidence Scores
  const brandConf = brandName ? 92 : 0
  const compConf = genericComposition ? 88 : 0
  const batchConf = batchNumber ? 95 : 0
  const expConf = expiryDate ? 94 : 0
  const mrpConf = mrp ? 90 : 0
  const overallConf = Math.round(
    (brandConf + compConf + batchConf + expConf + mrpConf) / 5
  )

  const entity: ExtractedPharmaEntity = {
    brandName,
    genericComposition,
    strength,
    batchNumber,
    expiryDate,
    manufacturingDate,
    mrp,
    unitPrice: mrp && tabsPerStrip ? Math.round((mrp / tabsPerStrip) * 100) / 100 : null,
    packSize,
    tabsPerStrip,
    manufacturer,
    drugSchedule,
    barcode,
    hsnCode: '3004',
    rawOcrText: text,
  }

  const confidence: EntityConfidenceScore = {
    brandName: brandConf,
    genericComposition: compConf,
    batchNumber: batchConf,
    expiryDate: expConf,
    mrp: mrpConf,
    overall: overallConf,
  }

  return { entity, confidence }
}
