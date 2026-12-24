/**
 * Balances over time: one line, from its first update to today.
 *
 * Server-rendered inline SVG like the debt charts: no chart library, no
 * client JavaScript, every point from the domain (`balanceHistory`). Stepped,
 * because a balance holds until the next update, and flat from the last
 * update to today. Each update is a dot; hover or a tap names its day and
 * figure through the dot's <title>.
 */

import { formatCents, type BalancePoint } from '@/domain'
import { humanDate } from '@/components/ui'

const WIDTH = 400
const HEIGHT = 200
const FONT = 14
const PAD = { top: 16, right: 12, bottom: 28, left: 72 }

function dayNumber(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number]
  return Date.UTC(y, m - 1, d) / 86_400_000
}

const dollars = (cents: number) => formatCents(cents).replace(/\.\d\d$/, '')

export function BalanceHistoryChart({
  name,
  points,
  today,
}: {
  name: string
  points: readonly BalancePoint[]
  today: string
}) {
  if (points.length === 0) return null
  const first = points[0]!
  const last = points.at(-1)!
  const end = last.on > today ? last.on : today
  const x0 = dayNumber(first.on)
  const span = Math.max(1, dayNumber(end) - x0)
  const yMax = Math.max(1, ...points.map((p) => p.cents))
  const plotW = WIDTH - PAD.left - PAD.right
  const plotH = HEIGHT - PAD.top - PAD.bottom
  const sx = (iso: string) => PAD.left + ((dayNumber(iso) - x0) / span) * plotW
  const sy = (cents: number) => PAD.top + plotH - (Math.max(0, cents) / yMax) * plotH

  const parts = [`M ${sx(first.on)} ${sy(first.cents)}`]
  for (const p of points.slice(1)) {
    parts.push(`H ${sx(p.on)}`, `V ${sy(p.cents)}`)
  }
  parts.push(`H ${sx(end)}`)
  const line = parts.join(' ')

  return (
    <figure className="m-0">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="h-auto w-full max-w-[40rem]"
        role="img"
        aria-label={`${name}: ${formatCents(first.cents)} on ${humanDate(first.on)}, ${formatCents(last.cents)} at the last update on ${humanDate(last.on)}, ${points.length} updates.`}
      >
        <line x1={PAD.left} y1={sy(0)} x2={WIDTH - PAD.right} y2={sy(0)} stroke="var(--color-line)" strokeWidth="1" />
        <text x="2" y={sy(yMax) + 4} fontSize={FONT} fill="var(--color-ink-soft)">
          {dollars(yMax)}
        </text>
        <text x="2" y={sy(0) + 4} fontSize={FONT} fill="var(--color-ink-soft)">
          $0
        </text>
        <text x={PAD.left} y={HEIGHT - 6} fontSize={FONT} fill="var(--color-ink-soft)">
          {humanDate(first.on)}
        </text>
        <text x={WIDTH - PAD.right} y={HEIGHT - 6} fontSize={FONT} textAnchor="end" fill="var(--color-ink-soft)">
          Today
        </text>

        <path
          d={`${line} V ${sy(0)} H ${sx(first.on)} Z`}
          fill="var(--color-ink-soft)"
          opacity="0.10"
        />
        <path d={line} fill="none" stroke="var(--color-ink-soft)" strokeWidth="2" strokeLinejoin="round" />
        {points.map((p) => (
          <g key={p.on}>
            <circle cx={sx(p.on)} cy={sy(p.cents)} r="3" fill="var(--color-ink-soft)" />
            {/* A wider invisible target, so a tap on a phone finds the dot. */}
            <circle cx={sx(p.on)} cy={sy(p.cents)} r="10" fill="transparent">
              <title>{`${humanDate(p.on)} · ${formatCents(p.cents)}`}</title>
            </circle>
          </g>
        ))}
      </svg>
    </figure>
  )
}
