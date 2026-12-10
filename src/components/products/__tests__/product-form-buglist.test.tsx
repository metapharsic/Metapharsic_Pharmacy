import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ProductForm } from '../product-form'

const mockPush = jest.fn()
const mockRefresh = jest.fn()
const mockToastSuccess = jest.fn()
const mockToastError = jest.fn()

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
        id: 'u1',
        branchId: 'branch-mubeen',
        branch: { id: 'branch-mubeen', name: 'Mubeen Medical store', code: 'MUBEEN' },
        organization: { id: 'org-1', name: 'Mubeen Medical store', territoryCode: 'IN' },
      },
    },
    status: 'authenticated',
  }),
}))

jest.mock('@/lib/hooks/use-toast', () => ({
  useToast: () => ({
    success: mockToastSuccess,
    error: mockToastError,
    info: jest.fn(),
    warning: jest.fn(),
  }),
}))

jest.mock('@/lib/i18n/i18n-context', () => ({
  useI18n: () => ({
    locale: 'en',
    territory: 'IN',
    isAr: false,
    territoryDef: {
      currency: { symbolEn: '₹', symbolAr: '₹', decimals: 2 },
    },
    t: (_k: string, fallback?: string) => fallback || _k,
  }),
}))

jest.mock('@/components/scanner/ai-strip-scanner-modal', () => ({
  AiStripScannerModal: () => null,
}))

jest.mock('@/lib/scanner/use-barcode-scanner', () => ({
  useBarcodeScanner: () => undefined,
}))

jest.mock('@/lib/scanner/barcode-sound', () => ({
  playBarcodeBeep: jest.fn(),
}))

jest.mock('@/components/ui/select', () => {
  const React = require('react')
  return {
    Select: ({ value, onValueChange, children }: any) => {
      const options: Array<{ value: string; label: string }> = []
      let triggerId: string | undefined
      const walk = (node: any) => {
        if (!node) return
        if (Array.isArray(node)) {
          node.forEach(walk)
          return
        }
        if (React.isValidElement(node)) {
          const props: any = node.props || {}
          if (props.id && !triggerId) triggerId = props.id
          if (props.value !== undefined && typeof props.children === 'string') {
            options.push({ value: String(props.value), label: props.children })
          } else if (props.value !== undefined && props.children !== undefined) {
            options.push({ value: String(props.value), label: String(props.children) })
          }
          if (props.children) walk(props.children)
        }
      }
      walk(children)
      return (
        <select
          id={triggerId}
          value={value ?? ''}
          onChange={(e) => onValueChange?.(e.target.value)}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )
    },
    SelectTrigger: ({ children }: any) => <>{children}</>,
    SelectValue: () => null,
    SelectContent: ({ children }: any) => <>{children}</>,
    SelectItem: ({ children }: any) => <>{children}</>,
  }
})

// Polyfill Radix UI Select pointer capture / scrollIntoView / ResizeObserver for jsdom
beforeAll(() => {
  global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => undefined
  Element.prototype.releasePointerCapture = () => undefined
  Element.prototype.scrollIntoView = () => undefined
})

describe('BugList.xlsx UI Workflow: ProductForm', () => {
  const fetchMock = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = fetchMock as unknown as typeof fetch

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.includes('/api/categories/options')) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            data: [{ id: 'cat-1', name: 'Antibiotics', parentName: 'Therapeutic' }],
          }),
        } as Response
      }
      if (url.includes('/api/hsn-codes')) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            data: [{ code: '3004', description: 'Medicaments', gstRate: 12, cgstRate: 6, sgstRate: 6, igstRate: 12 }],
          }),
        } as Response
      }
      if (url.includes('/api/branches')) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            data: [{ id: 'branch-mubeen', name: 'Mubeen Medical store', code: 'MUBEEN', isActive: true }],
          }),
        } as Response
      }
      if (url === '/api/products' && init?.method === 'POST') {
        return {
          ok: true,
          json: async () => ({
            success: true,
            data: { id: 'prod-new', name: 'Amoxicillin 500mg' },
          }),
        } as Response
      }
      return { ok: true, json: async () => ({ success: true, data: [] }) } as Response
    })
  })

  it('verifies UOM dropdown, dynamic Tabs/Volume field, Pack Size auto-label, Rx auto-check, active store auto-select, and full submit', async () => {
    render(<ProductForm successHref="/products" />)

    // Wait for categories & branches to load
    await waitFor(() => {
      expect(screen.getByText('Antibiotics')).toBeInTheDocument()
    })

    // BUG-2 & BUG-3 & BUG-4: Strip shows Tabs / Caps per Strip and auto-formats Pack Size
    const tabsInput = screen.getByLabelText(/Tabs \/ Caps per Strip/i) as HTMLInputElement
    expect(tabsInput).toBeInTheDocument()
    fireEvent.change(tabsInput, { target: { value: '10' } })
    const packInput = screen.getByLabelText(/Packaging Label \(Pack Size\)/i) as HTMLInputElement
    expect(packInput.value).toBe('1 Strip of 10 Tabs')

    // Switch Unit of Measure dropdown to Bottle -> hides Tabs per Strip & shows Net Volume / Weight
    const uomSelect = document.getElementById('product-uom') as HTMLSelectElement
    fireEvent.change(uomSelect, { target: { value: 'Bottle' } })

    await waitFor(() => {
      expect(screen.queryByLabelText(/Tabs \/ Caps per Strip/i)).not.toBeInTheDocument()
      expect(screen.getByLabelText(/Net Volume \/ Weight/i)).toBeInTheDocument()
    })

    // Switch back to Strip for full product creation
    fireEvent.change(document.getElementById('product-uom') as HTMLSelectElement, {
      target: { value: 'Strip' },
    })
    await waitFor(() => {
      expect(screen.getByLabelText(/Tabs \/ Caps per Strip/i)).toBeInTheDocument()
    })
    fireEvent.change(screen.getByLabelText(/Tabs \/ Caps per Strip/i), {
      target: { value: '10' },
    })

    // BUG-7: Selecting Schedule H auto-checks Prescription required (Rx)
    const rxCheckbox = screen.getByRole('checkbox', { name: /Prescription required \(Rx\)/i })
    expect(rxCheckbox).toHaveAttribute('aria-checked', 'false')

    const scheduleSelect = screen.getByDisplayValue('OTC (General Sale)') as HTMLSelectElement
    fireEvent.change(scheduleSelect, { target: { value: 'H' } })

    await waitFor(() => {
      expect(rxCheckbox).toHaveAttribute('aria-checked', 'true')
    })

    // BUG-6: Unchecked Load batch into inventory shows 0-stock warning + 1-click Load Initial Stock Now
    expect(screen.getByText(/0 stock \(Out of Stock\)/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Load Initial Stock Now/i }))

    // BUG-5: Active store (Mubeen Medical store) is auto-selected inside expanded batch section
    await waitFor(() => {
      expect(screen.getByLabelText(/Batch Number \(B\.No\)/i)).toBeInTheDocument()
      expect(screen.getByText(/Mubeen Medical store/i)).toBeInTheDocument()
    })

    // Fill required fields and submit
    fireEvent.change(screen.getByLabelText(/Product Name \*/i), {
      target: { value: 'Amoxicillin 500mg' },
    })
    fireEvent.change(screen.getByLabelText(/SKU \*/i), {
      target: { value: 'AMX-500' },
    })
    fireEvent.change(screen.getByLabelText(/MRP/i), {
      target: { value: '120' },
    })
    fireEvent.click(screen.getByText('Antibiotics'))
    fireEvent.change(screen.getByLabelText(/Batch Number \(B\.No\)/i), {
      target: { value: '26D044' },
    })
    fireEvent.change(screen.getByLabelText(/Expiry Date \(EXP\)/i), {
      target: { value: '2026-12-01' },
    })
    fireEvent.change(screen.getByLabelText(/Storage Rack \/ Shelf Location/i), {
      target: { value: 'A1-SHELF-01' },
    })

    fireEvent.submit(document.querySelector('form')!)

    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find(
        ([u, opts]) => u === '/api/products' && opts?.method === 'POST'
      )
      expect(postCall).toBeDefined()
      const sentBody = JSON.parse(postCall![1].body as string)
      expect(sentBody.drugSchedule).toBe('H')
      expect(sentBody.isPrescriptionRequired).toBe(true)
      expect(sentBody.unitOfMeasure).toBe('Strip')
      expect(sentBody.initialBatch).toEqual(
        expect.objectContaining({
          batchNumber: '26D044',
          expiryDate: '2026-12-01',
          quantity: 10,
          branchId: 'branch-mubeen',
          rack: 'A1-SHELF-01',
        })
      )
      expect(mockToastSuccess).toHaveBeenCalledWith('Product created successfully')
    })
  }, 20000)
})
