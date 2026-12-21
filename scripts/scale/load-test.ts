/**
 * Phase 7 — load test (workbook §20: "load tests pass").
 *
 *   npx tsx scripts/scale/load-test.ts --url http://localhost:5888 --email owner@shop.com --password ***
 *        [--concurrency 20] [--seconds 30] [--p95 1500] [--paths /api/products,/api/customers]
 *
 * Signs in once (NextAuth credentials), then N virtual users call the GET
 * endpoints in a loop for the given time. PASS = p95 under the limit and
 * fewer than 1 % errors. Result stored in DrTestRun (kind LOAD_TEST).
 * Run it against a test or staging copy, not the live shop during opening hours.
 */
import { PrismaClient } from '@prisma/client'

import { arg, loadEnv } from './env'

loadEnv()

const DEFAULT_PATHS = ['/api/products?limit=20', '/api/customers?limit=20', '/api/inventory?limit=20', '/api/sales?limit=20']

function pct(sorted: number[], p: number): number {
  if (!sorted.length) return 0
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]
}

async function signIn(base: string, email: string, password: string): Promise<string> {
  const jar = new Map<string, string>()
  const keep = (res: Response) => {
    const raw = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? []
    for (const c of raw) {
      const [kv] = c.split(';')
      const i = kv.indexOf('=')
      jar.set(kv.slice(0, i), kv.slice(i + 1))
    }
  }
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
  const csrfRes = await fetch(`${base}/api/auth/csrf`)
  keep(csrfRes)
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string }
  const res = await fetch(`${base}/api/auth/callback/credentials`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookie() },
    body: new URLSearchParams({ csrfToken, email, password, json: 'true' }).toString(),
  })
  keep(res)
  if (![...jar.keys()].some((k) => k.includes('session-token'))) throw new Error('Sign-in failed (check e-mail/password)')
  return cookie()
}

async function main() {
  const base = (arg('url') || process.env.NEXTAUTH_URL || 'http://localhost:5888').replace(/\/$/, '')
  const email = arg('email')
  const password = arg('password')
  if (!email || !password) throw new Error('--email and --password are required')
  const concurrency = Number(arg('concurrency') || 20)
  const seconds = Number(arg('seconds') || 30)
  const p95Limit = Number(arg('p95') || 1500)
  const paths = (arg('paths') || DEFAULT_PATHS.join(',')).split(',').map((p) => p.trim()).filter(Boolean)

  const prisma = new PrismaClient()
  const run = await prisma.drTestRun.create({ data: { kind: 'LOAD_TEST', status: 'RUNNING', triggeredBy: email } })
  const started = Date.now()
  try {
    const cookie = await signIn(base, email, password)
    // Warm up each path once (first compile in dev mode is slow).
    const usable: string[] = []
    for (const p of paths) {
      const r = await fetch(base + p, { headers: { cookie } })
      await r.arrayBuffer()
      if (r.status < 400) usable.push(p)
      else console.warn(`skip ${p}: HTTP ${r.status}`)
    }
    if (!usable.length) throw new Error('No usable paths')

    const lat: number[] = []
    let errors = 0
    const perPath: Record<string, number[]> = {}
    const end = Date.now() + seconds * 1000
    let i = 0
    const worker = async () => {
      while (Date.now() < end) {
        const p = usable[i++ % usable.length]
        const t0 = performance.now()
        try {
          const r = await fetch(base + p, { headers: { cookie } })
          await r.arrayBuffer()
          if (r.status >= 500 || r.status === 429) errors++
        } catch {
          errors++
        }
        const ms = performance.now() - t0
        lat.push(ms)
        ;(perPath[p] ??= []).push(ms)
      }
    }
    await Promise.all(Array.from({ length: concurrency }, worker))
    lat.sort((a, b) => a - b)
    const total = lat.length
    const errorRatePct = total ? (errors / total) * 100 : 100
    const result = {
      base,
      concurrency,
      seconds,
      requests: total,
      rps: Math.round(total / seconds),
      p50: Math.round(pct(lat, 50)),
      p95: Math.round(pct(lat, 95)),
      p99: Math.round(pct(lat, 99)),
      errorRatePct: Number(errorRatePct.toFixed(2)),
      p95Limit,
      perPath: Object.fromEntries(
        Object.entries(perPath).map(([p, v]) => {
          v.sort((a, b) => a - b)
          return [p, { n: v.length, p95: Math.round(pct(v, 95)) }]
        })
      ),
    }
    const passed = result.p95 <= p95Limit && errorRatePct < 1
    console.table(result.perPath)
    console.log(JSON.stringify({ ...result, perPath: undefined }, null, 2))
    await prisma.drTestRun.update({
      where: { id: run.id },
      data: { status: passed ? 'PASSED' : 'FAILED', finishedAt: new Date(), durationMs: Date.now() - started, details: result },
    })
    console.log(passed ? '✅ Load test passed' : `❌ Load test failed (p95 ${result.p95} ms, errors ${result.errorRatePct} %)`)
    if (!passed) process.exitCode = 1
  } catch (e) {
    await prisma.drTestRun
      .update({ where: { id: run.id }, data: { status: 'FAILED', finishedAt: new Date(), durationMs: Date.now() - started, details: { error: e instanceof Error ? e.message : String(e) } } })
      .catch(() => null)
    throw e
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((e) => {
  console.error('❌', e instanceof Error ? e.message : e)
  process.exit(1)
})
