/**
 * Stopping quickly when Docker asks.
 *
 * On SIGTERM Next.js stops taking new connections and waits for the open ones
 * to close. A browser keeps its connections open long after its last answer,
 * so without help a stop lasts as long as somebody has Ballast open, and
 * Docker (and Watchtower) kill the process after ten seconds in which nothing
 * answers. So: once no request is being answered, the connections left are
 * closed and Next.js finishes its own shutdown at once. A request still being
 * answered gets a few seconds to finish and is then cut off, which is what the
 * kill did to it anyway. A write is one transaction, so a cut one leaves
 * nothing half done.
 */

import diagnostics from 'node:diagnostics_channel'
import type { Server, ServerResponse } from 'node:http'

export const STOP_WITHIN_MS = 5_000
const LOOK_EVERY_MS = 50

let installed = false

/** Called once, before the first request, because Next.js keeps its server to itself: Node says which server each request came to. */
export function stopQuicklyOnSigterm(
  proc: { once(event: 'SIGTERM', listener: () => void): unknown; exit(code: number): void } = process,
): void {
  if (proc === process) {
    if (installed) return
    installed = true
  }
  const servers = new Set<Server>()
  const answering = new Set<ServerResponse>()
  diagnostics.subscribe('http.server.request.start', (message) => {
    const { server, response } = message as { server: Server; response: ServerResponse }
    servers.add(server)
    answering.add(response)
    response.once('close', () => answering.delete(response))
  })
  proc.once('SIGTERM', () => {
    // unref: neither timer holds the process open once everything else is done.
    setTimeout(() => proc.exit(0), STOP_WITHIN_MS).unref()
    setInterval(() => {
      if (answering.size === 0) for (const server of servers) server.closeAllConnections()
    }, LOOK_EVERY_MS).unref()
  })
}
