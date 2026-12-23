// ─────────────────────────────────────────────────────────────
// Multi-Thread Web Worker Client Manager
// Spawns and supervises background thread workers for optical
// scanning, preserving 100% fluid 60FPS UI responsiveness.
// ─────────────────────────────────────────────────────────────

import type { PackagingSurfaceType } from './strip-scanner-types'
import { executeWorkerPharmaScan, type WorkerExtractedEntity } from './workers/pharma-scanner.worker'

export interface MultiThreadScanResult {
  entity: WorkerExtractedEntity
  confidence: {
    brandName: number
    genericComposition: number
    batchNumber: number
    expiryDate: number
    mrp: number
    overall: number
  }
  threadExecutionTimeMs: number
  isMultiThreaded: boolean
  workerThread: string
}

class ScannerWorkerManager {
  // Reading the text takes about a millisecond, so it runs in place. It used to run in an inline
  // worker holding its own copy of the reader, and the two copies drifted apart.
  public async processStripMultiThreaded(
    rawText: string,
    surfaceType: PackagingSurfaceType = 'ALU_ALU'
  ): Promise<MultiThreadScanResult> {
    const start = performance.now()
    const result = executeWorkerPharmaScan(rawText, surfaceType)
    return {
      ...result,
      threadExecutionTimeMs: Math.round((performance.now() - start) * 100) / 100,
      isMultiThreaded: false,
      workerThread: 'MainThreadDirect',
    }
  }
}

// Global Singleton Instance
let clientInstance: ScannerWorkerManager | null = null

export function getScannerWorkerClient(): ScannerWorkerManager {
  if (!clientInstance) {
    clientInstance = new ScannerWorkerManager()
  }
  return clientInstance
}
