import { EventEmitter, once } from 'node:events'
import { createServer, type ServerResponse } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { STOP_WITHIN_MS, stopQuicklyOnSigterm } from '../shutdown'

afterEach(() => {
  vi.useRealTimers()
})

function fakeProcess() {
  return Object.assign(new EventEmitter(), { exit: vi.fn() })
}

describe('stopping when Docker asks', () => {
  it('exits after the cap whatever is open, well before Docker kills it at ten seconds', () => {
    vi.useFakeTimers()
    const proc = fakeProcess()
    stopQuicklyOnSigterm(proc)

    vi.advanceTimersByTime(60_000)
    expect(proc.exit).not.toHaveBeenCalled()

    proc.emit('SIGTERM')
    vi.advanceTimersByTime(STOP_WITHIN_MS - 1)
    expect(proc.exit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(proc.exit).toHaveBeenCalledWith(0)
    expect(STOP_WITHIN_MS).toBeLessThan(10_000)
  })

  it('lets a request finish, then closes the connections browsers keep open', async () => {
    const proc = fakeProcess()
    stopQuicklyOnSigterm(proc)
    let open: ServerResponse | undefined
    const server = createServer((_request, response) => {
      open = response
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const { port } = server.address() as AddressInfo

    // A connection opened ahead of time and never used, as Chrome does.
    const spare = connect(port, '127.0.0.1')
    await once(spare, 'connect')
    const client = connect(port, '127.0.0.1')
    client.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n')
    let answer = ''
    client.on('data', (chunk) => (answer += chunk.toString()))
    await once(server, 'request')

    let closed = false
    const closing = once(server, 'close').then(() => (closed = true))
    proc.emit('SIGTERM')
    server.close()
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(closed).toBe(false)

    open?.end('done')
    await Promise.all([closing, once(client, 'close')])
    expect(answer).toContain('done')
    expect(proc.exit).not.toHaveBeenCalled()
  })
})
