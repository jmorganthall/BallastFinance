'use client'

import { useRouter } from 'next/navigation'
import type { AnnualFeeSetup } from '@/domain/annual-fee'
import type { DebtFormValues } from '@/domain/debt-form'
import { updateDebtAction } from '@/server/actions'
import { DebtForm } from '../debt-form'

/** The full form in place of the debt's figures; saved, the figures come back. */
export function DebtEditor({
  debtId,
  initial,
  fees,
  lastChecked,
}: {
  debtId: string
  initial: DebtFormValues
  fees: AnnualFeeSetup
  lastChecked?: string
}) {
  const router = useRouter()
  return (
    <DebtForm
      action={updateDebtAction}
      initial={initial}
      debtId={debtId}
      submitLabel="Save changes"
      onSaved={() => router.replace(`/debts/${debtId}`)}
      fees={fees}
      lastChecked={lastChecked}
    />
  )
}
