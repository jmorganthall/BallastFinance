import { describe, expect, it } from 'vitest'
import { debtBalanceOn, debtLineWithin, debtOverTime, debtRangeFrom, type DebtBalanceStep } from '../debt-over-time'
import { ledgerOf, type RecordedEvent } from '../ledger'

const step = (on: string, at: number, kind: DebtBalanceStep['kind'], amountCents: number): DebtBalanceStep => ({
  on,
  at: String(at),
  kind,
  amountCents,
})

describe('a debt’s balance on a day', () => {
  it('is the last balance stated by then, less the payments recorded after it', () => {
    const steps = [
      step('2026-11-01', 1, 'stated', 100000),
      step('2026-11-10', 2, 'paid', 30000),
      step('2026-11-20', 3, 'stated', 90000),
      step('2026-12-05', 4, 'paid', 90000),
    ]
    expect(debtBalanceOn(steps, '2026-10-31')).toBeNull()
    expect(debtBalanceOn(steps, '2026-11-15')).toBe(70000)
    expect(debtBalanceOn(steps, '2026-11-30')).toBe(90000)
    expect(debtBalanceOn(steps, '2026-12-31')).toBe(0)
  })

  it('leaves out a payment recorded before the statement it is in', () => {
    // Paid on the 5th, then the card's balance typed the same day: the statement already has it.
    const steps = [step('2026-12-01', 1, 'stated', 50000), step('2026-12-05', 2, 'paid', 10000), step('2026-12-05', 3, 'stated', 40000)]
    expect(debtBalanceOn(steps, '2026-12-05')).toBe(40000)
  })

  it('adds what plans put on the card after the statement, less what was paid for it', () => {
    const steps = [
      step('2026-12-01', 1, 'stated', 0),
      step('2026-12-09', 2, 'charged', 562087),
      step('2026-12-20', 3, 'paid_charges', 562087),
    ]
    expect(debtBalanceOn(steps, '2026-12-10')).toBe(562087)
    expect(debtBalanceOn(steps, '2026-12-31')).toBe(0)
  })
})

describe('debt over time, three ways', () => {
  const debts = [
    { id: 'delta', category: 'consumer' as const },
    { id: 'citi', category: 'consumer' as const },
    { id: 'house', category: 'mortgage' as const },
    { id: 'truck', category: 'auto' as const },
  ]
  const steps = new Map<string, DebtBalanceStep[]>([
    ['delta', [step('2026-11-30', 1, 'stated', 400000), step('2026-12-26', 5, 'paid', 400000), step('2026-12-29', 6, 'stated', 400000)]],
    ['citi', [step('2026-12-23', 7, 'stated', 1539953)]],
    ['house', [step('2026-11-30', 2, 'stated', 30000000), step('2026-12-02', 3, 'paid', 255924)]],
    ['truck', [step('2026-11-30', 4, 'stated', 2000000)]],
  ])

  it('adds up each line on every day something was recorded, and today', () => {
    const [all, noMortgage, consumer] = debtOverTime({ debts, steps, today: '2026-12-31' })
    expect(all!.name).toBe('Total Debt')
    expect(noMortgage!.points.map((p) => p.cents)).toEqual([2400000, 3939953, 3539953, 3939953, 3939953])
    // A payoff charged back up is no progress; Citi joins the line on the day it has a balance.
    expect(consumer).toMatchObject({ key: 'consumer', name: 'Consumer Debt' })
    expect(consumer!.points).toEqual([
      { on: '2026-11-30', cents: 400000 },
      { on: '2026-12-23', cents: 1939953 },
      { on: '2026-12-26', cents: 1539953 },
      { on: '2026-12-29', cents: 1939953 },
      { on: '2026-12-31', cents: 1939953 },
    ])
    expect(all!.points[1]).toEqual({ on: '2026-12-02', cents: 32144076 })
  })

  it('opens a range with where the line stood on its first day', () => {
    const points = [
      { on: '2026-06-01', cents: 500000 },
      { on: '2026-11-15', cents: 300000 },
      { on: '2026-12-31', cents: 200000 },
    ]
    expect(debtLineWithin(points, '3', '2026-12-31')).toEqual({
      points: [{ on: '2026-09-30', cents: 500000 }, ...points.slice(1)],
      changeCents: -300000,
    })
    expect(debtLineWithin(points, 'all', '2026-12-31').changeCents).toBe(-300000)
    expect(debtLineWithin([{ on: '2026-12-31', cents: 1 }], '6', '2026-12-31')).toEqual({
      points: [{ on: '2026-12-31', cents: 1 }],
      changeCents: 0,
    })
    const [, , consumer] = debtOverTime({ debts, steps, today: '2026-12-31' })
    expect(consumer!.ranges['12'].points[0]!.on).toBe('2026-11-30')
  })

  it('reads a range from the address, six months otherwise', () => {
    expect(debtRangeFrom('12')).toBe('12')
    expect(debtRangeFrom('all')).toBe('all')
    expect(debtRangeFrom('7')).toBe('6')
    expect(debtRangeFrom(undefined)).toBe('6')
  })

  it('has no points before any counted debt has a balance', () => {
    expect(debtOverTime({ debts, steps: new Map(), today: '2026-12-31' }).map((l) => l.points)).toEqual([[], [], []])
  })
})

describe('the ledger’s balance steps', () => {
  const at = 1_790_000_000_000_000
  const row = (id: string, kind: string, offset: number, payload: Record<string, unknown>, on = '2026-12-24'): RecordedEvent => ({
    id,
    kind,
    on,
    recordedAtMicros: String(at + offset),
    payload,
  })

  it('lists statements, payments of both kinds and the zero a clearing payment writes, in the order recorded', () => {
    const ledger = ledgerOf({
      events: [
        row('a', 'debt_added', 0, { debt_id: 'alt', balance_cents: 305095, as_of: '2026-12-23' }),
        row('p', 'payment_confirmed', 1, { debt_id: 'alt', amount_cents: 296104 }),
        row('z', 'debt_balance_updated', 1, { debt_id: 'alt', balance_cents: 0, cleared_by_payment: true }),
        row('i', 'instruction_issued', 2, { instruction_id: 'd1', type: 'debt_payment', amount_cents: 5000, target_id: 'citi', target_label: 'Citi' }),
        row('c', 'instruction_confirmed', 3, { instruction_id: 'd1', actual_amount_cents: 6000 }),
      ],
      lineItems: [],
      debts: [
        { id: 'alt', balanceRecordedAtMicros: String(at + 1), statedBalanceCents: 0, balanceAsOf: '2026-12-24' },
        // Entered before every fact was logged: its row's balance opens it.
        { id: 'citi', balanceRecordedAtMicros: String(at - 10), statedBalanceCents: 1539953, balanceAsOf: '2026-12-23' },
      ],
    })
    const alt = ledger.debtBalanceSteps.get('alt')!
    expect(alt.map((s) => s.kind)).toEqual(['stated', 'paid', 'stated'])
    expect(debtBalanceOn(alt, '2026-12-23')).toBe(305095)
    expect(debtBalanceOn(alt, '2026-12-24')).toBe(0)
    const citi = ledger.debtBalanceSteps.get('citi')!
    expect(citi).toEqual([
      { on: '2026-12-23', at: String(at - 10), kind: 'stated', amountCents: 1539953 },
      { on: '2026-12-24', at: String(at + 3), kind: 'paid', amountCents: 6000 },
    ])
    expect(debtBalanceOn(citi, '2026-12-31')).toBe(1533953)
  })
})
