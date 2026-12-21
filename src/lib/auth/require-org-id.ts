/**
 * Return the caller's organization id, or throw 403 Forbidden.
 * Use before creating any tenant-owned record (Product, Customer, Supplier, Doctor, Category):
 * those columns are NOT NULL since Phase 1 (IMPLEMENTATION_BASELINE §15 D12).
 */
export function requireOrgId(user: { organizationId?: string | null } | null | undefined): string {
  const orgId = user?.organizationId
  if (!orgId) {
    throw new Error('Forbidden: user is not assigned to an organization')
  }
  return orgId
}
