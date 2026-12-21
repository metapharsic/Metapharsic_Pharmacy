/**
 * Tenant isolation (Phase 1, IMPLEMENTATION_BASELINE §15 D11): pin the current
 * organization for the rest of this transaction. With the policies in
 * `prisma/rls/tenant-rls.sql` applied, PostgreSQL then hides and rejects rows
 * of every other organization. Call it first inside `prisma.$transaction`.
 * No-op on clients without raw SQL (unit-test fakes).
 */
export async function setTenantDbContext(
  tx: { $executeRaw?: (query: TemplateStringsArray, ...values: unknown[]) => Promise<unknown> },
  organizationId: string
): Promise<void> {
  if (!organizationId) throw new Error('Forbidden: organization context is required')
  if (typeof tx.$executeRaw !== 'function') return
  await tx.$executeRaw`SELECT set_config('app.current_org', ${organizationId}, true)`
}
