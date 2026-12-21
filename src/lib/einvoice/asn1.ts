/**
 * Minimal DER encoder/decoder — enough to build a PKCS#10 CSR for ZATCA and read fields
 * from an X.509 certificate. No external dependency.
 */

function lengthBytes(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len])
  const bytes: number[] = []
  let n = len
  while (n > 0) {
    bytes.unshift(n & 0xff)
    n >>= 8
  }
  return Buffer.from([0x80 | bytes.length, ...bytes])
}

export function tlv(tag: number, value: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), lengthBytes(value.length), value])
}

export const seq = (...items: Buffer[]) => tlv(0x30, Buffer.concat(items))
export const set = (...items: Buffer[]) => tlv(0x31, Buffer.concat(items))
export const int = (n: number) => tlv(0x02, Buffer.from([n]))
export const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, 'utf8'))
export const printable = (s: string) => tlv(0x13, Buffer.from(s, 'ascii'))
export const octet = (b: Buffer) => tlv(0x04, b)
export const bitString = (b: Buffer) => tlv(0x03, Buffer.concat([Buffer.from([0]), b]))
export const ctx = (n: number, value: Buffer, constructed = true) => tlv((constructed ? 0xa0 : 0x80) | n, value)

export function oid(dotted: string): Buffer {
  const parts = dotted.split('.').map(Number)
  const out: number[] = [parts[0] * 40 + parts[1]]
  for (const p of parts.slice(2)) {
    const stack: number[] = [p & 0x7f]
    let v = p >> 7
    while (v > 0) {
      stack.unshift((v & 0x7f) | 0x80)
      v >>= 7
    }
    out.push(...stack)
  }
  return tlv(0x06, Buffer.from(out))
}

export interface DerNode {
  tag: number
  start: number // offset of the tag byte
  headerLength: number
  length: number
  value: Buffer
  children?: DerNode[]
}

export function parseDer(buf: Buffer, offset = 0, end = buf.length): DerNode[] {
  const nodes: DerNode[] = []
  let i = offset
  while (i < end) {
    const tag = buf[i]
    let len = buf[i + 1]
    let hl = 2
    if (len & 0x80) {
      const n = len & 0x7f
      len = 0
      for (let k = 0; k < n; k++) len = (len << 8) | buf[i + 2 + k]
      hl = 2 + n
    }
    const value = buf.subarray(i + hl, i + hl + len)
    const node: DerNode = { tag, start: i, headerLength: hl, length: len, value }
    if (tag & 0x20) node.children = parseDer(buf, i + hl, i + hl + len)
    nodes.push(node)
    i += hl + len
  }
  return nodes
}
