'use client'

// ─────────────────────────────────────────────────────────────
// Component — UserForm
// Create / Edit user with role selection and branch assignment
// ─────────────────────────────────────────────────────────────
import { zodResolver } from '@hookform/resolvers/zod'
import { CheckCircle2, Loader2, QrCode } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'

import { MfaQrSetupCard } from '@/components/auth/mfa-qr-setup-card'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useToast } from '@/lib/hooks/use-toast'

// ─── Schema ──────────────────────────────────────────────────

const formSchema = z
  .object({
    name: z.string().min(2, 'Name must be at least 2 characters'),
    email: z.string().email('Enter a valid email'),
    password: z
      .string()
      .min(8, 'Minimum 8 characters')
      .regex(/[A-Z]/, 'Must contain uppercase')
      .regex(/[a-z]/, 'Must contain lowercase')
      .regex(/[0-9]/, 'Must contain a number')
      .optional()
      .or(z.literal('')),
    phone: z.string().optional(),
    roleIds: z.array(z.string()).min(1, 'At least one role is required'),
    branchId: z.string().optional(),
    territory: z.string().optional(),
    mfaEnabled: z.boolean().optional(),
    isActive: z.boolean(),
  })

type FormValues = z.infer<typeof formSchema>

// ─── Types ───────────────────────────────────────────────────

type RoleOption = { id: string; displayName: string; name: string }
type BranchOption = { id: string; name: string; code: string; isHeadOffice: boolean }
type UserInit = {
  id?: string
  name: string
  email: string
  phone?: string | null
  branchId?: string | null
  territory?: string | null
  mfaEnabled?: boolean
  isActive: boolean
  userRoles: { role: RoleOption }[]
}

interface UserFormProps {
  initialData?: UserInit
  onSuccess?: () => void
  onCancel?: () => void
}

// ─── Component ───────────────────────────────────────────────

export function UserForm({ initialData, onSuccess, onCancel }: UserFormProps) {
  const toast = useToast()
  const isEditing = Boolean(initialData?.id)
  const [roles, setRoles] = useState<RoleOption[]>([])
  const [branches, setBranches] = useState<BranchOption[]>([])
  const [loadingMeta, setLoadingMeta] = useState(true)
  const [passwordConfirmedModalOpen, setPasswordConfirmedModalOpen] = useState(false)
  const [createdUserQr, setCreatedUserQr] = useState<{ id: string; name: string; email: string } | null>(null)

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: initialData?.name ?? '',
      email: initialData?.email ?? '',
      password: '',
      phone: initialData?.phone ?? '',
      branchId: initialData?.branchId ?? '',
      territory: initialData?.territory ?? 'IN',
      mfaEnabled: initialData?.mfaEnabled ?? false,
      roleIds: initialData?.userRoles?.filter((ur) => ur && ur.role)?.map((ur) => ur.role.id) ?? [],
      isActive: initialData?.isActive ?? true,
    },
  })

  const selectedRoleIds = watch('roleIds')

  // Fetch available roles and branches
  useEffect(() => {
    Promise.all([
      fetch('/api/roles').then((r) => r.json()),
      fetch('/api/branches').then((r) => r.json()),
    ])
      .then(([rolesRes, branchesRes]) => {
        if (rolesRes.success && Array.isArray(rolesRes.data)) {
          setRoles(rolesRes.data as RoleOption[])
        }
        if (branchesRes.success && Array.isArray(branchesRes.data)) {
          const loadedBranches = branchesRes.data as BranchOption[]
          setBranches(loadedBranches)
          if (!initialData?.branchId && loadedBranches.length > 0) {
            const preferred = loadedBranches.find((b) => b.isHeadOffice) || loadedBranches[0]
            setValue('branchId', preferred.id)
          }
        }
      })
      .catch(() => toast.error('Failed to load user configuration metadata'))
      .finally(() => setLoadingMeta(false))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function toggleRole(roleId: string) {
    const current = selectedRoleIds
    const next = current.includes(roleId)
      ? current.filter((id) => id !== roleId)
      : [...current, roleId]
    setValue('roleIds', next, { shouldValidate: true })
  }

  async function onSubmit(data: FormValues) {
    const url = isEditing ? `/api/users/${initialData!.id}` : '/api/users'
    const method = isEditing ? 'PUT' : 'POST'

    // Don't send empty password on edit
    const body: Record<string, any> = { ...data }
    if (isEditing && !body.password) delete body.password
    if (!body.branchId) body.branchId = null

    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

    if (res.ok) {
      const json = (await res.json().catch(() => ({}))) as { data?: { id?: string; name?: string; email?: string } }
      const passwordChanged = Boolean(body.password)
      toast.success(
        passwordChanged
          ? 'Password changed & user account updated successfully'
          : isEditing
            ? 'User updated successfully'
            : 'User created successfully'
      )
      if (!isEditing && json.data?.id) {
        setCreatedUserQr({
          id: json.data.id,
          name: json.data.name || body.name,
          email: json.data.email || body.email,
        })
      } else if (passwordChanged) {
        setValue('password', '')
        setPasswordConfirmedModalOpen(true)
      } else {
        onSuccess?.()
      }
    } else {
      const json = (await res.json()) as { error?: { message?: string } }
      toast.error(json.error?.message ?? 'Something went wrong')
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      {/* Name */}
      <div className="space-y-1">
        <Label htmlFor="name">Full Name *</Label>
        <Input id="name" {...register('name')} placeholder="John Doe" />
        {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
      </div>

      {/* Email */}
      <div className="space-y-1">
        <Label htmlFor="email">Email *</Label>
        <Input id="email" type="email" {...register('email')} placeholder="john@example.com" />
        {errors.email && <p className="text-xs text-destructive">{errors.email.message}</p>}
      </div>

      {/* Password */}
      <div className="space-y-1">
        <Label htmlFor="password">
          {isEditing ? 'New Password (leave blank to keep current)' : 'Password *'}
        </Label>
        <Input id="password" type="password" {...register('password')} placeholder="••••••••" />
        {errors.password && <p className="text-xs text-destructive">{errors.password.message}</p>}
      </div>

      {/* Phone */}
      <div className="space-y-1">
        <Label htmlFor="phone">Phone</Label>
        <Input id="phone" {...register('phone')} placeholder="+91 9876543210" />
      </div>

      {/* Branch Assignment */}
      <div className="space-y-1">
        <Label htmlFor="branchId">Branch Assignment</Label>
        <select
          id="branchId"
          {...register('branchId')}
          className="w-full h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring text-foreground"
        >
          <option value="">All Branches (Global Access)</option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name} ({b.code}){b.isHeadOffice ? ' — Head Office' : ''}
            </option>
          ))}
        </select>
        <p className="text-[11px] text-muted-foreground">
          Restricts staff member permissions and cash drawer sessions to this specific location.
        </p>
      </div>

      {/* Roles */}
      <div className="space-y-2">
        <Label>Roles *</Label>
        {loadingMeta ? (
          <p className="text-sm text-muted-foreground">Loading roles…</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {roles.map((role) => {
              const selected = selectedRoleIds.includes(role.id)
              return (
                <button
                  key={role.id}
                  type="button"
                  onClick={() => toggleRole(role.id)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                    selected
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-transparent hover:bg-muted text-foreground'
                  }`}
                >
                  {role.displayName}
                </button>
              )
            })}
          </div>
        )}
        {errors.roleIds && (
          <p className="text-xs text-destructive">{errors.roleIds.message}</p>
        )}
      </div>

      {/* Assigned Sovereign Zone / Territory */}
      <div className="space-y-1">
        <Label htmlFor="territory">Assigned Sovereign Zone / Territory *</Label>
        <select
          id="territory"
          {...register('territory')}
          className="w-full h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring text-foreground"
        >
          <option value="IN">🇮🇳 India (CDSCO / GST / DPCO)</option>
          <option value="SA">🇸🇦 Saudi Arabia (ZATCA / SFDA)</option>
          <option value="OM">🇴🇲 Sultanate of Oman (MoH / 5% OTA)</option>
          <option value="BH">🇧🇭 Kingdom of Bahrain (NHRA / NBR)</option>
          <option value="QA">🇶🇦 State of Qatar (MoPH)</option>
          <option value="MV">🇲🇻 Republic of Maldives (MIRA / Aasandha)</option>
        </select>
        <p className="text-[11px] text-muted-foreground">
          Segregates drug catalog, tax slabs, currency, and regulatory compliance strictly to this territory.
        </p>
      </div>

      {/* Two-Factor Authentication (MFA) Toggle */}
      <div className="flex items-center justify-between rounded-lg border border-border p-3 bg-muted/30">
        <div className="space-y-0.5">
          <Label htmlFor="mfaEnabled" className="text-xs font-semibold cursor-pointer">
            Two-Factor Authentication (MFA)
          </Label>
          <p className="text-[11px] text-muted-foreground">
            Enforce 6-digit TOTP code verification for this user upon login.
          </p>
        </div>
        <input
          id="mfaEnabled"
          type="checkbox"
          {...register('mfaEnabled')}
          className="h-4 w-4 rounded border-input"
        />
      </div>

      {/* Active toggle */}
      <div className="flex items-center gap-2">
        <input
          id="isActive"
          type="checkbox"
          {...register('isActive')}
          className="h-4 w-4 rounded border-input"
        />
        <Label htmlFor="isActive" className="font-normal">
          Active account
        </Label>
      </div>

      {/* Actions */}
      <div className="flex justify-end gap-2 pt-2">
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel} disabled={isSubmitting}>
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {isEditing ? 'Save Changes' : 'Create User'}
        </Button>
      </div>

      {/* Newly Registered User Authenticator QR Setup Dialog */}
      <Dialog
        open={Boolean(createdUserQr)}
        onOpenChange={(open) => {
          if (!open) {
            setCreatedUserQr(null)
            onSuccess?.()
          }
        }}
      >
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <QrCode className="h-5 w-5 text-teal-600" />
              Register in Authenticator App
            </DialogTitle>
            <DialogDescription>
              Scan this QR code with Google Authenticator, Microsoft Authenticator, or 1Password for{' '}
              <span className="font-semibold text-foreground">{createdUserQr?.email}</span>.
            </DialogDescription>
          </DialogHeader>
          {createdUserQr && (
            <MfaQrSetupCard userId={createdUserQr.id} title={createdUserQr.name || createdUserQr.email} />
          )}
          <DialogFooter>
            <Button
              type="button"
              onClick={() => {
                setCreatedUserQr(null)
                onSuccess?.()
              }}
            >
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Password Change Confirmation Popup */}
      <Dialog
        open={passwordConfirmedModalOpen}
        onOpenChange={(open) => {
          setPasswordConfirmedModalOpen(open)
          if (!open) onSuccess?.()
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-5 w-5" />
              Password Updated
            </DialogTitle>
            <DialogDescription>
              The account password has been changed successfully and any previous login lockout has been cleared.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              onClick={() => {
                setPasswordConfirmedModalOpen(false)
                onSuccess?.()
              }}
            >
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  )
}
