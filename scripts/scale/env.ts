/** Load .env / .env.local without overriding variables already set (scripts only). */
import fs from 'fs'
import path from 'path'

export function loadEnv(): void {
  for (const file of ['.env', '.env.local']) {
    const p = path.resolve(process.cwd(), file)
    if (!fs.existsSync(p)) continue
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^([^#\s]+?)=(.*)$/)
      if (!m || process.env[m[1].trim()] !== undefined) continue
      let val = m[2].trim()
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1)
      process.env[m[1].trim()] = val
    }
  }
}

export function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

export function flag(name: string): boolean {
  return process.argv.includes(`--${name}`)
}

/** postgresql://user:***@host/db for logs. */
export function redact(url: string): string {
  return url.replace(/(\/\/[^:/@]+):[^@]*@/, '$1:***@')
}
