// SPDX-License-Identifier: GPL-3.0-or-later
import type { CpStack } from './protocol/cpStack'

export function createWorkerPeripheral(send: (message: object) => void) {
  let active: CpStack | undefined
  let workerEpoch = 0
  let stackEpoch: number | undefined
  let ready = false
  let speechActive: boolean | undefined

  function emit(message: object) {
    try { send(message) } catch { /* IPC already closed. Receiver shutdown handles cleanup. */ }
  }

  function update(snapshot: ReturnType<CpStack['peripheralState']>, changedStack = false) {
    const newChannel = changedStack || snapshot.epoch !== stackEpoch
    if (newChannel) workerEpoch++
    if (newChannel || snapshot.ready !== ready || snapshot.speechActive !== speechActive) {
      stackEpoch = snapshot.epoch
      ready = snapshot.ready
      speechActive = snapshot.speechActive
      emit({ type: 'peripheral-state', workerEpoch, ready, speechActive })
    }
  }

  function select(stack?: CpStack) {
    if (active === stack) return
    active?.removeListener('peripheral-state', update)
    active = stack
    active?.on('peripheral-state', update)
    update(active?.peripheralState() ?? { epoch: 0, ready: false, speechActive: undefined, selectDown: false }, true)
  }

  function handle(message: any) {
    if (message?.type !== 'peripheral-action') return false
    const { token, workerEpoch: epoch, command, action, steps, down, cleanup, expiresAt } = message
    const reply = (result: { status: string, reason?: string }) =>
      emit({ type: 'peripheral-result', token, workerEpoch: epoch, ...result })
    if (!active || !ready || epoch !== workerEpoch || stackEpoch === undefined) {
      reply({ status: 'rejected', reason: 'not-ready' })
      return true
    }
    try {
      active.dispatchPeripheral({
        epoch: stackEpoch, command, action: action === 'press' ? 'select' : action, steps, down, cleanup, expiresAt
      }, reply)
    } catch {
      reply({ status: 'unknown', reason: 'write-failed' })
    }
    return true
  }

  async function release() {
    const current = active
    select()
    if (!current) return
    let timeout: NodeJS.Timeout | undefined
    try {
      await Promise.race([
        Promise.resolve(current.releasePeripheral()),
        new Promise<void>(resolve => { timeout = setTimeout(resolve, 100) })
      ])
    } catch { /* A disconnected event channel cannot deliver a release. */ }
    finally { clearTimeout(timeout) }
  }

  return { select, handle, release }
}
