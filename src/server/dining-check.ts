/**
 * One way to ask SupaPark. The nightly look and "Read it now" can fall
 * together, and two taps can too: whoever asks while a read is going waits
 * for that one. In memory: Ballast is one process. On globalThis because the
 * scheduler and the pages are bundled apart.
 */

import type { Engine } from '@/server/engine'

type DiningCheck = Awaited<ReturnType<Engine['refreshDining']>>

declare global {
  // eslint-disable-next-line no-var
  var __ballastDiningCheck: Promise<DiningCheck> | undefined
}

export function checkDining(engine: Pick<Engine, 'refreshDining'>, options: { now?: boolean } = {}): Promise<DiningCheck> {
  globalThis.__ballastDiningCheck ??= engine.refreshDining(options).finally(() => {
    globalThis.__ballastDiningCheck = undefined
  })
  return globalThis.__ballastDiningCheck
}
