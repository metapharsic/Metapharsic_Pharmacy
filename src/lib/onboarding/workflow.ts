/**
 * Phase 3 — onboarding status workflow (workbook §4.2 status table). Pure module.
 */

export const ONBOARDING_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'UNDER_REVIEW',
  'ACTION_REQUIRED',
  'APPROVED',
  'PROVISIONING',
  'ACTIVE',
  'SUSPENDED',
  'CLOSED',
] as const
export type OnboardingStatus = (typeof ONBOARDING_STATUSES)[number]

export const ONBOARDING_ACTIONS = [
  'SUBMIT',
  'START_REVIEW',
  'REQUEST_CHANGES',
  'APPROVE',
  'PROVISION',
  'ACTIVATE',
  'SUSPEND',
  'REACTIVATE',
  'CLOSE',
] as const
export type OnboardingAction = (typeof ONBOARDING_ACTIONS)[number]

const TRANSITIONS: Record<OnboardingStatus, Partial<Record<OnboardingAction, OnboardingStatus>>> = {
  DRAFT: { SUBMIT: 'SUBMITTED', CLOSE: 'CLOSED' },
  SUBMITTED: { START_REVIEW: 'UNDER_REVIEW', REQUEST_CHANGES: 'ACTION_REQUIRED', CLOSE: 'CLOSED' },
  UNDER_REVIEW: { APPROVE: 'APPROVED', REQUEST_CHANGES: 'ACTION_REQUIRED', CLOSE: 'CLOSED' },
  ACTION_REQUIRED: { SUBMIT: 'SUBMITTED', CLOSE: 'CLOSED' },
  APPROVED: { PROVISION: 'PROVISIONING', REQUEST_CHANGES: 'ACTION_REQUIRED', CLOSE: 'CLOSED' },
  PROVISIONING: { ACTIVATE: 'ACTIVE', CLOSE: 'CLOSED' },
  ACTIVE: { SUSPEND: 'SUSPENDED', CLOSE: 'CLOSED' },
  SUSPENDED: { REACTIVATE: 'ACTIVE', CLOSE: 'CLOSED' },
  CLOSED: {},
}

export const ACTION_LABELS: Record<OnboardingAction, string> = {
  SUBMIT: 'Submit',
  START_REVIEW: 'Start review',
  REQUEST_CHANGES: 'Ask for changes',
  APPROVE: 'Approve',
  PROVISION: 'Create tenant',
  ACTIVATE: 'Activate (go live)',
  SUSPEND: 'Suspend',
  REACTIVATE: 'Reactivate',
  CLOSE: 'Close',
}

/** Case fields can be edited only before approval. */
export const EDITABLE_STATUSES: OnboardingStatus[] = ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'ACTION_REQUIRED']
/** Documents can be uploaded until the tenant is created. */
export const UPLOAD_STATUSES: OnboardingStatus[] = ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'ACTION_REQUIRED', 'APPROVED']

export function isOnboardingStatus(s: string): s is OnboardingStatus {
  return (ONBOARDING_STATUSES as readonly string[]).includes(s)
}

export function nextStatus(from: string, action: string): OnboardingStatus | null {
  if (!isOnboardingStatus(from)) return null
  return (TRANSITIONS[from] as Record<string, OnboardingStatus | undefined>)[action] ?? null
}

export function allowedActions(from: string): OnboardingAction[] {
  if (!isOnboardingStatus(from)) return []
  return Object.keys(TRANSITIONS[from]) as OnboardingAction[]
}

/** Actions that must carry a note (reason). */
export function actionNeedsNote(action: string): boolean {
  return action === 'REQUEST_CHANGES' || action === 'SUSPEND' || action === 'CLOSE'
}
