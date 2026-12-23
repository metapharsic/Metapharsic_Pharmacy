/** "Provision Main Store" must never touch a customer shop (23 Dec 2026: it moved an Indian shop to Oman). */
jest.mock('@/lib/db/prisma', () => {
  const client = {
    organization: { findFirst: jest.fn(), update: jest.fn() },
    branch: { findFirst: jest.fn(), update: jest.fn() },
    user: { findFirst: jest.fn() },
  }
  return { __esModule: true, default: client, prisma: client }
})

import prisma from '@/lib/db/prisma'

import {
  MainOrganizationMissingError,
  provisionMainDispensary,
} from '../sovereign-tenant-provisioner'

const mockPrisma = prisma as unknown as {
  organization: { findFirst: jest.Mock; update: jest.Mock }
  branch: { update: jest.Mock }
}

describe('provisionMainDispensary', () => {
  it('refuses and changes nothing when there is no main organization', async () => {
    const customer = { id: 'org-1', code: 'SHOP', slug: 'shop', name: 'Customer shop' }
    // A lookup without a filter would return the customer's shop
    mockPrisma.organization.findFirst.mockImplementation(async (args?: { where?: unknown }) =>
      args?.where ? null : customer
    )

    await expect(provisionMainDispensary('OM')).rejects.toBeInstanceOf(MainOrganizationMissingError)

    expect(mockPrisma.organization.update).not.toHaveBeenCalled()
    expect(mockPrisma.branch.update).not.toHaveBeenCalled()
  })
})
