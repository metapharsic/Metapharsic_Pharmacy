import type { SubscriptionNotice } from '@/lib/auth/account-access'

/** Tells the shop owner or manager that the subscription is ending or has ended. */
export function SubscriptionBanner({ notice }: { notice: SubscriptionNotice }) {
  const days = `${notice.daysLeft} day${notice.daysLeft === 1 ? '' : 's'}`
  return (
    <div
      role="alert"
      className={`px-6 py-2 text-center text-sm font-medium text-white ${notice.expired ? 'bg-red-600' : 'bg-amber-600'}`}
    >
      {notice.expired
        ? `Your subscription has ended. Access stops in ${days}. Please renew now.`
        : `Your subscription ends in ${days}. Please renew.`}
    </div>
  )
}
