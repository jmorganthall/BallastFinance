/**
 * Where the household pays bills from (paid on credit, `src/domain/credit.ts`):
 * one of Ballast's accounts, or an account Ballast does not hold, by the name
 * the household knows it by. The same form is on Settings and, while it has
 * not been said, on This week beside the to-dos that need it.
 */

import type { BillsAccount } from '@/domain'
import { saveBillsAccountAction } from '@/server/actions'

const field =
  'mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]'

export function BillsAccountForm({
  accounts,
  bills,
  back,
}: {
  accounts: readonly { id: string; name: string }[]
  bills: BillsAccount | null
  /** Set on This week, so saving comes back to it rather than to Settings. */
  back?: '/'
}) {
  return (
    <form action={saveBillsAccountAction} className="space-y-4">
      {back ? <input type="hidden" name="back" value={back} /> : null}
      <label className="block text-sm font-medium">
        Is it one of your Ballast accounts?
        <select
          name="bills_account_id"
          defaultValue={bills?.kind === 'reserve_account' ? bills.accountId : ''}
          className={field}
        >
          <option value="">No, an account Ballast does not hold (name it below)</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              Yes: {a.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm font-medium">
        If not, its name
        <input
          name="bills_account_name"
          defaultValue={bills?.kind === 'named' ? bills.name : ''}
          placeholder="Debt Payment"
          className={field}
        />
        <span className="mt-1 block text-xs font-normal text-[var(--color-ink-soft)]">
          When a plan&apos;s spend goes on a card, This week asks you to move the plan&apos;s money here and to
          make an ad hoc payment to the card from here.
        </span>
      </label>
      <button type="submit" className="w-full rounded-xl border border-[var(--color-line)] px-4 py-3 font-medium">
        Save
      </button>
    </form>
  )
}
