import { describe, expect, it } from 'vitest'
import { balanceHistory, balanceSeriesFor, onePointADay, totalOf } from '../balance-history'
import type { DebtHistoryEntry } from '../debt'
import { ledgerOf, type RecordedEvent } from '../ledger'

const count = (id: string, on: string, micros: string, reserveAccountId: string, amountCents: number): RecordedEvent => ({
  id,
  kind: 'balance_confirmed',
  on,
  recordedAtMicros: micros,
  payload: { reserve_account_id: reserveAccountId, amount_cents: amountCents },
})

describe('the ledger keeps every count', () => {
  it('lists each account’s counts in the order recorded, beside the latest', () => {
    const ledger = ledgerOf({
      events: [count('e2', '2026-11-08', '2000', 'a', 5000), count('e1', '2026-11-01', '1000', 'a', 4000), count('e3', '2026-11-08', '3000', 'b', 100)],
      lineItems: [],
      debts: [],
    })
    expect(ledger.countHistory.get('a')).toEqual([
      { amountCents: 4000, on: '2026-11-01' },
      { amountCents: 5000, on: '2026-11-08' },
    ])
    expect(ledger.countHistory.get('b')).toEqual([{ amountCents: 100, on: '2026-11-08' }])
    expect(ledger.counts.find((c) => c.accountId === 'a')?.amountCents).toBe(5000)
  })
})

describe('balance history', () => {
  it('keeps one point a day, the later recorded', () => {
    expect(
      onePointADay([
        { on: '2026-11-02', cents: 300 },
        { on: '2026-11-01', cents: 100 },
        { on: '2026-11-01', cents: 200 },
      ]),
    ).toEqual([
      { on: '2026-11-01', cents: 200 },
      { on: '2026-11-02', cents: 300 },
    ])
  })

  const debtHistory = new Map<string, DebtHistoryEntry[]>([
    [
      'card',
      [
        { on: '2026-10-01', kind: 'stated', amountCents: 100_000 },
        { on: '2026-10-15', kind: 'paid', amountCents: 20_000 },
        { on: '2026-11-01', kind: 'stated', amountCents: 80_000 },
      ],
    ],
    ['car', [{ on: '2026-10-20', kind: 'entered' }, { on: '2026-11-05', kind: 'stated', amountCents: 1_500_000 }]],
  ])

  const history = balanceHistory({
    accounts: [
      { id: 'a', name: 'Annual' },
      { id: 'never', name: 'Never counted' },
    ],
    counts: new Map([['a', [{ on: '2026-10-03', amountCents: 50_000 }, { on: '2026-11-03', amountCents: 65_000 }]]]),
    debts: [
      { id: 'card', name: 'Visa' },
      { id: 'car', name: 'Car loan' },
    ],
    debtHistory,
  })

  it('reads only the balances a person stated, never a payment or an entry with no figure', () => {
    const visa = history.debts.find((d) => d.key === 'debt:card')!
    expect(visa.points).toEqual([
      { on: '2026-10-01', cents: 100_000 },
      { on: '2026-11-01', cents: 80_000 },
    ])
    expect(visa.changeCents).toBe(-20_000)
    expect(history.debts.find((d) => d.key === 'debt:car')!.points).toEqual([{ on: '2026-11-05', cents: 1_500_000 }])
  })

  it('leaves out an account never counted', () => {
    expect(history.accounts.map((a) => a.key)).toEqual(['account:a'])
  })

  it('adds up each line’s latest figure, each from its own first point', () => {
    expect(history.owed!.points).toEqual([
      { on: '2026-10-01', cents: 100_000, includes: 1 },
      { on: '2026-11-01', cents: 80_000, includes: 1 },
      { on: '2026-11-05', cents: 1_580_000, includes: 2 },
    ])
    expect(history.owed!.allCountedFrom).toBe('2026-11-05')
    expect(history.held!.points.map((p) => p.cents)).toEqual([50_000, 65_000])
    expect(history.held!.allCountedFrom).toBeUndefined()
  })

  it('a total of nothing is empty', () => {
    expect(totalOf([])).toEqual([])
    expect(balanceHistory({ accounts: [], counts: new Map(), debts: [], debtHistory: new Map() })).toEqual({
      held: null,
      owed: null,
      accounts: [],
      debts: [],
    })
  })

  it('shows the line asked for, else what is owed', () => {
    expect(balanceSeriesFor(history, 'account:a')?.name).toBe('Annual')
    expect(balanceSeriesFor(history, 'nonsense')?.key).toBe('owed')
    expect(balanceSeriesFor(history, undefined)?.key).toBe('owed')
  })
})
