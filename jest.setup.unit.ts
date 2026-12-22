// Unit tests fake the database and the login, so every service counts as on here. The switches
// have their own tests: src/lib/services/*.test.ts and services.integration.test.ts.
jest.mock('@/lib/services/user-services', () => ({
  getUserServices: async () => ({ all: true, places: [], rows: [] }),
  listEnabled: () => [],
  isServiceOn: () => true,
}))
jest.mock('@/lib/services/service-access', () => ({
  ServiceOffError: class ServiceOffError extends Error {},
  loadShopServices: async () => null,
  isServiceOnForShop: async () => true,
  isServiceOnForBranch: async () => true,
  isServiceOnForSale: async () => true,
  isServiceOnForPurchase: async () => true,
}))
