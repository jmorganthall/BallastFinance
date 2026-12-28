'use server'

/**
 * Server actions: the only route from the browser into a mutation, and each one
 * goes through the engine (PRD §10 -- no handler touches tables).
 */

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireEngine } from '@/server/session'
import {
  INTAKE_CONTRACT_VERSION,
  assertCivilDate,
  describeRecurrence,
  dvcMonthTestQuery,
  recurrenceOf,
  type CivilDate,
  type DebtInput,
  type DebtRowInput,
  type Recurrence,
  type PlannedPlace,
  type TimelineStart,
  type TimelineStartChoice,
  type TripDestination,
} from '@/domain'
import type { Engine } from '@/server/engine'
import { checkForUpdatesNow, runningBuild } from '@/server/version'
import { crowdRun, runCrowds } from '@/server/crowd-run'
import { startDvcPull } from '@/server/dvc-pull-runner'
import {
  callWatchtower,
  selfUpdateConfig,
  selfUpdateOffered,
  testWatchtower,
  updateUrl,
  watchtowerToken,
} from '@/server/self-update'
import { DEFAULT_BACKUP_DIR, checkBackupFolder } from '@/server/db-backup'

export interface FormState {
  problems: { path: string; message: string }[]
}

/**
 * Every write refreshes every screen. Every figure on a page is worked out
 * from the facts when the page is drawn, so what goes stale is only
 * the browser's copy of a page already visited; refreshing them all after
 * any change means no screen can show a figure from before it, whichever
 * pages that change happens to touch.
 */
function afterWrite(): void {
  revalidatePath('/', 'layout')
}

export async function createPackageAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { engine } = await requireEngine()

  const labels = formData.getAll('label').map(String)
  const amounts = formData.getAll('unit_amount').map(String)
  const quantities = formData.getAll('quantity').map(String)
  const dueDates = formData.getAll('due_date').map(String)
  const accounts = formData.getAll('reserve_account').map(String)
  const units = formData.getAll('recurrence_unit').map(String)
  const everys = formData.getAll('recurrence_every').map(String)

  const lineItems = labels
    .map((label, i) => ({
      label,
      unit_amount: amounts[i] ?? '',
      quantity: Number(quantities[i] ?? '1') || 1,
      due_date: dueDates[i] ?? '',
      reserve_account: accounts[i] ?? '',
      recurrence: recurrenceOf(everys[i] ?? 1, units[i] ?? 'none'),
    }))
    // An untouched blank row is not an error, it is just not a line item.
    .filter((item) => item.label.trim() !== '' || item.unit_amount.trim() !== '')

  const result = await engine.createPackageFromIntake({
    contract_version: INTAKE_CONTRACT_VERSION,
    package: { name: String(formData.get('name') ?? ''), module: 'manual' },
    line_items: lineItems,
  })

  if (!result.ok) return { problems: result.problems }

  afterWrite()
  redirect(`/packages/${result.packageId}`)
}

/**
 * "Saving since" for each repeating part, as the commit or edit form posted
 * it (PRD D30, D33): one question with three answers -- the last time it
 * came round, the day the plan started, or another day, typed. The form
 * names every part it asked (`timeline_part`), and for each posts
 * `timeline_start_<id>` and, under "another day", `timeline_date_<id>`. A
 * part the form did not ask about keeps its setting. Nothing is checked
 * here beyond the shape: the engine judges the day against today and the
 * due date, in plain words.
 */
function readTimelineChoices(formData: FormData): Record<string, TimelineStartChoice> {
  const shown = formData.getAll('timeline_part').map(String)
  const kinds: readonly TimelineStart[] = ['last_occurrence', 'commit', 'typed']
  return Object.fromEntries(
    shown.map((id) => {
      const posted = String(formData.get(`timeline_start_${id}`) ?? '')
      const kind = kinds.find((k) => k === posted) ?? 'last_occurrence'
      const date = String(formData.get(`timeline_date_${id}`) ?? '').trim()
      return [
        id,
        { kind, date: kind === 'typed' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null },
      ]
    }),
  )
}

/** Commit, with the one optional number: how much is already set aside (PRD §5). */
export async function commitPackageAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { parseAmountOrNull } = await import('@/domain')
  const { EngineError } = await import('@/server/engine')
  const packageId = String(formData.get('package_id'))
  const timelineStartByLineItem = readTimelineChoices(formData)
  const fail = (message: string): never =>
    redirect(`/packages/${packageId}?error=${encodeURIComponent(message)}`)

  try {
    // Taking the offer recomputes it here rather than believing the form: the
    // figure decides a weekly number, so it comes from the same place the screen
    // got it, not from whatever was posted back. Only a part starting today is
    // offered anything; one starting at its last occurrence, or at a day the
    // person gave, already counts it.
    if (formData.get('use_suggested')) {
      const suggested = await engine.suggestedOpenings(packageId, { timelineStartByLineItem })
      await engine.commitPackage(packageId, {
        openingByLineItem: Object.fromEntries(suggested.map((s) => [s.lineItemId, s.cents])),
        timelineStartByLineItem,
      })
    } else {
      const raw = String(formData.get('opening') ?? '').trim()
      const openingCents = raw === '' ? 0 : parseAmountOrNull(raw)
      if (openingCents === null || openingCents < 0) {
        fail('Enter what is already set aside as an amount, like 250, or leave it blank.')
      }
      await engine.commitPackage(packageId, { openingCents: openingCents!, timelineStartByLineItem })
    }
  } catch (error) {
    if (error instanceof EngineError) fail(error.message)
    throw error
  }
  afterWrite()
}

/**
 * How often, as a form sends it: a unit ("none" for a one-off) and a count.
 * An unusable pair is a one-off rather than an error -- the same reading the
 * domain gives it, so a screen and the engine can never disagree.
 */
function readRecurrence(formData: FormData): Recurrence | null {
  return recurrenceOf(formData.get('recurrence_every') ?? 1, formData.get('recurrence_unit'))
}

/** Every field of a part, in one save. */
export async function updateLineItemAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { parseAmountOrNull } = await import('@/domain')
  const { EngineError } = await import('@/server/engine')
  const lineItemId = String(formData.get('line_item_id'))
  const packageId = String(formData.get('package_id'))
  const fail = (message: string): never =>
    redirect(`/packages/${packageId}?error=${encodeURIComponent(message)}`)

  const label = String(formData.get('label') ?? '').trim()
  if (!label) fail('Every part needs a name.')
  const unitAmountCents = parseAmountOrNull(formData.get('unit_amount') as string)
  if (unitAmountCents === null || unitAmountCents <= 0) fail('Enter the cost of one as an amount, like 600.')
  const quantity = Number(formData.get('quantity'))
  if (!Number.isInteger(quantity) || quantity < 1) fail('How many must be a whole number, at least one.')
  const dueDate = String(formData.get('due_date') ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) fail('Pick the date it is needed by.')
  const reserveAccountId = String(formData.get('reserve_account') ?? '')
  if (!reserveAccountId) fail('Pick the account it is saved in.')

  // The question is only on the form for a part that already repeats; a
  // part that starts repeating with this save gets the default for one.
  const choice = formData.get('timeline_shown') ? readTimelineChoices(formData)[lineItemId] : undefined

  try {
    await engine.updateLineItem(lineItemId, {
      label,
      unitAmountCents: unitAmountCents!,
      quantity,
      dueDate,
      reserveAccountId,
      recurrence: readRecurrence(formData),
      ...(choice ? { timelineStart: choice.kind, timelineStartDate: choice.date ?? null } : {}),
    })
  } catch (error) {
    if (error instanceof EngineError) fail(error.message)
    throw error
  }

  afterWrite()
  redirect(`/packages/${packageId}?saved=1`)
}

/** How an annual fee is saved for: its account and Saving since. The fee itself is changed on the card. */
export async function updateAnnualFeePartAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { EngineError } = await import('@/server/engine')
  const lineItemId = String(formData.get('line_item_id'))
  const packageId = String(formData.get('package_id'))
  const reserveAccountId = String(formData.get('reserve_account') ?? '')
  const choice = readTimelineChoices(formData)[lineItemId]
  try {
    await engine.updateLineItem(lineItemId, {
      ...(reserveAccountId ? { reserveAccountId } : {}),
      ...(choice ? { timelineStart: choice.kind, timelineStartDate: choice.date ?? null } : {}),
    })
  } catch (error) {
    if (!(error instanceof EngineError)) throw error
    redirect(`/packages/${packageId}?error=${encodeURIComponent(error.message)}`)
  }
  afterWrite()
  redirect(`/packages/${packageId}?saved=1`)
}

export async function addLineItemAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { parseAmountOrNull } = await import('@/domain')
  const { EngineError } = await import('@/server/engine')
  const packageId = String(formData.get('package_id'))
  const fail = (message: string): never =>
    redirect(`/packages/${packageId}?error=${encodeURIComponent(message)}`)

  const label = String(formData.get('label') ?? '').trim()
  if (!label) fail('Every part needs a name.')
  const unitAmountCents = parseAmountOrNull(formData.get('unit_amount') as string)
  if (unitAmountCents === null || unitAmountCents <= 0) fail('Enter the cost of one as an amount, like 600.')
  const quantity = Number(formData.get('quantity') || '1')
  if (!Number.isInteger(quantity) || quantity < 1) fail('How many must be a whole number, at least one.')
  const dueDate = String(formData.get('due_date') ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) fail('Pick the date it is needed by.')
  const reserveAccountId = String(formData.get('reserve_account') ?? '')
  if (!reserveAccountId) fail('Pick the account it is saved in.')

  try {
    await engine.addLineItem(packageId, {
      label,
      unitAmountCents: unitAmountCents!,
      quantity,
      dueDate,
      reserveAccountId,
      recurrence: readRecurrence(formData),
    })
  } catch (error) {
    if (error instanceof EngineError) fail(error.message)
    throw error
  }

  afterWrite()
  redirect(`/packages/${packageId}?saved=1`)
}

export async function retireLineItemAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const lineItemId = String(formData.get('line_item_id'))
  const packageId = String(formData.get('package_id'))
  await engine.retireLineItem(lineItemId)
  afterWrite()
}

export async function renamePackageAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { EngineError } = await import('@/server/engine')
  const packageId = String(formData.get('package_id'))
  try {
    await engine.renamePackage(packageId, String(formData.get('name') ?? ''))
  } catch (error) {
    if (error instanceof EngineError) {
      redirect(`/packages/${packageId}?error=${encodeURIComponent(error.message)}`)
    }
    throw error
  }
  afterWrite()
  redirect(`/packages/${packageId}?saved=1`)
}

export async function retirePackageAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const packageId = String(formData.get('package_id'))
  await engine.retirePackage(packageId)
  afterWrite()
  redirect('/packages')
}

/**
 * Delete a finished plan for good. The plan's name comes back with the form
 * and the engine refuses unless it matches, so a stray tap cannot do this.
 */
export async function deletePackageAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { EngineError } = await import('@/server/engine')
  const packageId = String(formData.get('package_id'))
  try {
    await engine.deletePackage(packageId, String(formData.get('confirm_name') ?? ''))
  } catch (error) {
    if (error instanceof EngineError) {
      redirect(`/packages/${packageId}?error=${encodeURIComponent(error.message)}`)
    }
    throw error
  }
  afterWrite()
  redirect('/packages')
}

/**
 * "Done" on a savings to-do (D62). The form names the to-do it was shown;
 * the figure is the button's when "Done: it's $X" was pressed, else what was
 * typed, and an empty box records nothing. This week then says what was
 * recorded (with Undo), or that the page was out of date and nothing was.
 */
export async function markTodoDoneAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { doneAmountFromForm, DONE_ITS_FIELD } = await import('@/domain')
  const { EngineError } = await import('@/server/engine')
  const amountCents = doneAmountFromForm({
    typed: formData.get('amount') === null ? null : String(formData.get('amount')),
    its: formData.get(DONE_ITS_FIELD) === null ? null : String(formData.get(DONE_ITS_FIELD)),
  })
  const key = String(formData.get('todo') ?? '')
  if (amountCents === null) redirect(`/?nothing=${encodeURIComponent(key)}#todo`)
  let target: string
  try {
    const result = await engine.markTodoDone({
      key,
      amountCents,
      seenPressId: String(formData.get('seen') ?? '') || null,
    })
    target =
      result.status === 'recorded'
        ? `/?done=${result.groupId}${result.newTodoKeys.length ? `&new=${encodeURIComponent(result.newTodoKeys.join(','))}` : ''}#todo`
        : `/?already=${result.press?.groupId ?? 'unknown'}${result.stillToDo ? '&still=1' : ''}#todo`
  } catch (error) {
    if (!(error instanceof EngineError)) throw error
    target = `/?done_error=${encodeURIComponent(error.message)}#todo`
  }
  afterWrite()
  redirect(target)
}

/**
 * "Done" on moving what plans put on cards into the bills account, or on
 * paying the card for it (paid on credit). The amount is the to-do's; the
 * form only names the to-do and the charges it showed.
 */
export async function confirmCreditMoveAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { EngineError } = await import('@/server/engine')
  try {
    await engine.confirmCreditMove({
      fromAccountId: String(formData.get('from_account_id') ?? ''),
      chargeIds: formData.getAll('charge_id').map(String),
    })
  } catch (error) {
    if (!(error instanceof EngineError)) throw error
    redirect(`/?error=${encodeURIComponent(error.message)}`)
  }
  afterWrite()
}

export async function confirmCreditPayoffAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { EngineError } = await import('@/server/engine')
  try {
    await engine.confirmCreditPayoff({
      debtId: String(formData.get('debt_id') ?? ''),
      chargeIds: formData.getAll('charge_id').map(String),
    })
  } catch (error) {
    if (!(error instanceof EngineError)) throw error
    redirect(`/?error=${encodeURIComponent(error.message)}`)
  }
  afterWrite()
}

/** Where the household pays bills from (paid on credit): one of Ballast's accounts, or one it does not hold, by name. */
export async function saveBillsAccountAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { EngineError } = await import('@/server/engine')
  const accountId = String(formData.get('bills_account_id') ?? '').trim()
  const name = String(formData.get('bills_account_name') ?? '').trim()
  // Asked on This week too, while it has not been said; only there comes back there.
  const onThisWeek = formData.get('back') === '/'
  try {
    if (!accountId && name === '') throw new EngineError('Pick one of your accounts, or name the one you pay bills from.')
    await engine.setBillsAccount(accountId ? { kind: 'reserve_account', accountId } : { kind: 'named', name })
  } catch (error) {
    if (!(error instanceof EngineError)) throw error
    redirect(`${onThisWeek ? '/' : '/settings'}?error=${encodeURIComponent(error.message)}`)
  }
  afterWrite()
  redirect(onThisWeek ? '/' : '/settings?saved=1')
}

/** Undo a press from Done lately (D62). */
export async function undoDoneAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { EngineError } = await import('@/server/engine')
  let target = '/?undone=1#todo'
  try {
    await engine.undoDone(String(formData.get('group') ?? ''))
  } catch (error) {
    if (!(error instanceof EngineError)) throw error
    target = `/?done_error=${encodeURIComponent(error.message)}#todo`
  }
  afterWrite()
  redirect(target)
}

export async function createReserveAccountAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const name = String(formData.get('name') ?? '').trim()
  const institutionLabel = String(formData.get('institution_label') ?? '').trim()
  const scope = formData.get('scope') === 'individual' ? 'individual' : 'household'

  if (name) {
    try {
      await engine.createReserveAccount({
        name,
        institutionLabel: institutionLabel || name,
        scope,
      })
    } catch (error) {
      redirect(`/settings?error=${encodeURIComponent((error as Error).message)}`)
    }
  }
  afterWrite()
}

// ---------------------------------------------------------------- Phase B

/**
 * A check-in (PRD §5, capability 3; D35). The user confirms what each
 * account actually holds; the count replaces the likely balance as the
 * account's money today, and the position runs forward again from it.
 */
export async function confirmBalancesAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const accounts = await engine.listReserveAccounts()
  const { countsFromForm } = await import('@/domain')
  // What was typed, or the figure "It's $X" showed (D57 (1)); a box that is
  // not an amount is skipped and the others still record.
  const counts = countsFromForm({
    accountIds: accounts.map((a) => a.id),
    field: (name) => {
      const value = formData.get(name)
      return typeof value === 'string' ? value : null
    },
  })
  let recorded = 0
  for (const count of counts) {
    try {
      await engine.confirmBalance({ reserveAccountId: count.accountId, amountCents: count.amountCents })
      recorded += 1
    } catch {
      // An account the viewer may not write is skipped, as before; the others still record.
    }
  }

  afterWrite()
  // The same form lives on This week (D34); it lands back where it was, with
  // how many it recorded, so a form sent with every box empty never says
  // "Balances recorded".
  redirect(formData.get('back') === 'home' ? `/?balances=${recorded}` : `/check-in?done=${recorded}`)
}

export async function confirmInstructionAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { parseAmountOrNull } = await import('@/domain')
  // A pay-a-debt to-do carries a box for what was actually paid (D49 (1));
  // blank or absent means the amount asked.
  const raw = formData.get('amount')
  const actual = typeof raw === 'string' && raw.trim() !== '' ? parseAmountOrNull(raw) : null
  if (actual !== null && actual < 0) {
    redirect(`/?error=${encodeURIComponent('Enter the amount you paid, like 150.')}`)
  }
  await engine.confirmInstruction({
    instructionId: String(formData.get('instruction_id')),
    actualAmountCents: actual ?? undefined,
  })
  afterWrite()
}

/**
 * The answer to "is the interest charged back?" for a debt's deals (D49
 * (9)), from This week's one-time to-do: recorded on its deals as a term.
 */
export async function setDealChargedBackAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const debtId = String(formData.get('debt_id'))
  const answer = formData.get('charged_back')
  if (answer !== 'yes' && answer !== 'no') redirect('/')
  const debt = (await engine.listDebts()).find((d) => d.id === debtId)
  if (!debt) redirect('/')
  await engine.updateDebt(debtId, {
    promoRules: debt!.promoRules.map((rule) =>
      rule.chargedBack === undefined ? { ...rule, chargedBack: answer === 'yes' } : rule,
    ),
  })
  afterWrite()
}

/**
 * "Done" on "Raise the monthly payment on <debt>" (D49 (6)): what is paid
 * each month now, recorded as the debt's planned payment, the way a transfer
 * change is recorded for an account.
 */
export async function raiseDebtPaymentAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { parseAmountOrNull } = await import('@/domain')
  const debtId = String(formData.get('debt_id'))
  const amountCents = parseAmountOrNull(formData.get('amount') as string)
  if (amountCents === null || amountCents <= 0) {
    redirect(`/?error=${encodeURIComponent('Enter what you pay each month now, like 478.75.')}`)
  }
  await engine.updateDebt(debtId, { plannedPaymentCents: amountCents })
  afterWrite()
}

/**
 * "Not doing this" on a to-do, or "stop this" on a running bump or cut (PRD
 * D18). One event; the numbers it changes change now, because changing the
 * transfer back is something the person has already done in the bank.
 */
export async function endInstructionAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  await engine.endInstruction({ instructionId: String(formData.get('instruction_id')) })
  afterWrite()
}

/** The round a "did this get spent?" form names (D53): the part and the round's due date. */
function roundOf(formData: FormData): { lineItemId: string; roundDue: string | null; key: string } {
  const lineItemId = String(formData.get('line_item_id'))
  const due = String(formData.get('round_due') ?? '').trim()
  const roundDue = /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : null
  return { lineItemId, roundDue, key: roundDue ? `${lineItemId}@${roundDue}` : lineItemId }
}

/** After a round changes, every screen that reads the position is stale. */

/**
 * "Record spend" (D53 (2)): money that went out against a round, any time.
 * Left blank, the engine records what the round still holds; it is never
 * read from a figure the form posted. A box that does not read as an amount
 * is said back under the card, not quietly swapped for the plan's figure.
 */
export async function recordSpendAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { EngineError } = await import('@/server/engine')
  const { lineItemId, roundDue, key } = roundOf(formData)
  const raw = String(formData.get('actual_amount') ?? '').trim()
  const back = snoozeBack(formData)
  // Paid on credit: the box ticked and a card picked. Ticked with no card is
  // said back, never recorded as paid from the account.
  const onCard = formData.get('on_card') === 'yes'
  const debtId = String(formData.get('debt_id') ?? '').trim()
  if (onCard && debtId === '') {
    redirect(`${back}?snooze_error=${encodeURIComponent('Pick the card it went on.')}&item=${key}`)
  }

  let amountCents: number | undefined
  if (raw !== '') {
    try {
      const { parseAmountToCents } = await import('@/domain')
      amountCents = parseAmountToCents(raw)
    } catch {
      redirect(`${back}?snooze_error=${encodeURIComponent('Enter what went out, like 350 or 349.99.')}&item=${key}`)
    }
  }
  try {
    await engine.recordSpend({ lineItemId, roundDue, amountCents, ...(onCard ? { debtId } : {}) })
  } catch (error) {
    if (!(error instanceof EngineError)) throw error
    redirect(`${back}?snooze_error=${encodeURIComponent(error.message)}&item=${key}`)
  }
  afterWrite()
  redirect(back)
}

/** "It was charged": a card's annual fee went on its card, which the engine reads from the part. */
export async function recordAnnualFeeAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { EngineError } = await import('@/server/engine')
  const { parseAmountOrNull } = await import('@/domain')
  const { lineItemId, roundDue, key } = roundOf(formData)
  const back = snoozeBack(formData)
  // A plan's page may have no question to say it under (a fee charged early), so there it goes at the top.
  const fail = (message: string): never =>
    redirect(
      back === '/'
        ? `/?snooze_error=${encodeURIComponent(message)}&item=${key}`
        : `${back}?error=${encodeURIComponent(message)}`,
    )

  const raw = String(formData.get('actual_amount') ?? '').trim()
  const amountCents = raw === '' ? undefined : parseAmountOrNull(raw)
  if (amountCents === null) return fail('Enter what was charged, like 95.')
  if (!roundDue) return fail('That annual fee is not open any more.')
  try {
    await engine.recordAnnualFeeCharged({ lineItemId, roundDue, amountCents })
  } catch (error) {
    if (!(error instanceof EngineError)) throw error
    fail(error.message)
  }
  afterWrite()
  redirect(back)
}

/** "Finish" (D53 (3)): the round is done; whatever it still held stays in the account. */
export async function finishRoundAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { EngineError } = await import('@/server/engine')
  const { lineItemId, roundDue, key } = roundOf(formData)
  const back = snoozeBack(formData)
  try {
    await engine.finishRound({ lineItemId, roundDue })
  } catch (error) {
    if (!(error instanceof EngineError)) throw error
    redirect(`${back}?snooze_error=${encodeURIComponent(error.message)}&item=${key}`)
  }
  afterWrite()
  redirect(back)
}

/** "Save back up to $X" (D53 (5)): the round's target goes back to its full total. */
export async function saveRoundBackUpAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { EngineError } = await import('@/server/engine')
  const { lineItemId, roundDue, key } = roundOf(formData)
  const back = snoozeBack(formData)
  try {
    if (!roundDue) throw new EngineError('Pick which one to save back up.')
    await engine.saveRoundBackUp({ lineItemId, roundDue })
  } catch (error) {
    if (!(error instanceof EngineError)) throw error
    redirect(`${back}?snooze_error=${encodeURIComponent(error.message)}&item=${key}`)
  }
  afterWrite()
  redirect(back)
}

/** "Undo" in a plan's history (D53 (6)): a correcting event, never an edit. */
export async function undoRoundEventAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { EngineError } = await import('@/server/engine')
  const back = snoozeBack(formData)
  try {
    await engine.undoRoundEvent({ eventId: String(formData.get('event_id')) })
  } catch (error) {
    if (!(error instanceof EngineError)) throw error
    redirect(`${back}?error=${encodeURIComponent(error.message)}`)
  }
  afterWrite()
  redirect(back)
}

/** Where a snooze form sends a person back to: This week, or a plan's page. */
function snoozeBack(formData: FormData): string {
  const packageId = String(formData.get('package_id') ?? '')
  return packageId ? `/packages/${packageId}` : '/'
}

/**
 * Snooze "did this get spent?" (D38): Tomorrow, Next transfer day, 1 week,
 * 1 month, or a picked day. The money stays held; only the asking stops.
 * Comes back to the page it was on, which says until when, with an undo.
 */
export async function snoozeCloseOutAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { EngineError } = await import('@/server/engine')
  const { isSnoozeChoice } = await import('@/domain')
  const { lineItemId, roundDue, key } = roundOf(formData)
  const choice = formData.get('choice')
  const picked = String(formData.get('snooze_date') ?? '').trim()
  const back = snoozeBack(formData)
  let until: string
  try {
    if (!isSnoozeChoice(choice)) throw new EngineError('Pick how long to snooze it.')
    if (picked !== '' && choice === 'date') assertCivilDate(picked)
    until = await engine.snoozeCloseOut({
      lineItemId,
      roundDue,
      choice,
      pickedDate: choice === 'date' && picked !== '' ? picked : null,
    })
  } catch (error) {
    const message =
      error instanceof EngineError
        ? error.message
        : choice === 'date'
          ? 'Pick the day to ask again.'
          : 'That did not save. Try again.'
    redirect(`${back}?snooze_error=${encodeURIComponent(message)}&item=${key}`)
  }
  afterWrite()
  redirect(`${back}?snoozed=${key}&until=${until}`)
}

/** "Wake it up" and "undo" (D38): the question asks again from today. */
export async function wakeCloseOutAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { EngineError } = await import('@/server/engine')
  try {
    const { lineItemId, roundDue } = roundOf(formData)
    await engine.snoozeCloseOut({ lineItemId, roundDue, wake: true })
  } catch (error) {
    // Answered in the meantime: there is nothing left to wake.
    if (!(error instanceof EngineError)) throw error
  }
  afterWrite()
  redirect(snoozeBack(formData))
}

/**
 * Record an allocation run (PRD §6). Produces a set of instructions, each of
 * which stays outstanding until a human confirms it happened.
 */
export async function runAllocationAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const raw = String(formData.get('floor') ?? '').trim()
  if (raw === '') return

  const { checkSplit, FUN_MONEY_FIELD, funMoneyReleaseFrom, parseAmountToCents, typedSplit } = await import('@/domain')
  let floorCents: number
  try {
    floorCents = parseAmountToCents(raw)
  } catch {
    redirect('/allocate?error=amount')
  }

  // This share-out's own split, when it was changed on the page; the usual one
  // otherwise. The usual one in Settings is never touched from here.
  const standing = await engine.allocationRules()
  const { rules } = checkSplit(standing, typedSplit(standing, (field) => formData.get(field)), floorCents)
  if (!rules) redirect('/allocate?error=split')

  // When this is the extra a check-in found in a reserve account, the run
  // also asks for it to be moved out of there.
  const from = String(formData.get('from') ?? '').trim()
  // The first step: which shortfalls to cover. The form names them; the
  // amounts are worked out again here from what is actually short.
  const cover = await engine.chosenShortfalls(formData.getAll('fill').map(String))
  await engine.runAllocation({
    floorCents,
    rules,
    cover,
    funMoney: funMoneyReleaseFrom(formData.get(FUN_MONEY_FIELD)),
    ...(from ? { sourceAccountId: from } : {}),
  })
  afterWrite()
  redirect('/')
}

// ---------------------------------------------------------------- Phase D

/**
 * What the add-a-debt form gets back. A problem names the box it belongs to,
 * so the form can show it in place and keep everything the person typed. A
 * redirect on error was what used to wipe the form.
 */
export interface DebtFormState {
  problems: { field: string; message: string }[]
  /** Bumped on every successful add, so the form knows to clear itself. */
  saved: number
}

export async function createDebtAction(
  previous: DebtFormState,
  formData: FormData,
): Promise<DebtFormState> {
  const { engine } = await requireEngine()
  const { debtFormValuesFrom, parseDebtForm, DebtDataError } = await import('@/domain')
  const { EngineError } = await import('@/server/engine')

  // The browser already ran this same validator; running it again here is what
  // makes the browser's check a convenience rather than the only guard.
  const parsed = parseDebtForm(debtFormValuesFrom((name) => formData.get(name)), {
    feeNeedsAccount: (await engine.annualFeePlan()) === null,
  })
  if (!parsed.ok) return { problems: parsed.problems, saved: previous.saved }

  try {
    await engine.createDebt(parsed.input)
  } catch (error) {
    // A rejected debt comes back as a readable message on the page rather than
    // a crash; the rate guard exists to be seen, not to break the form.
    if (error instanceof DebtDataError || error instanceof EngineError) {
      return { problems: [{ field: 'form', message: error.message }], saved: previous.saved }
    }
    throw error
  }

  afterWrite()
  return { problems: [], saved: previous.saved + 1 }
}

/**
 * Correct a debt from the same form that added it. The terms go through
 * updateDebt; a changed balance is a statement balance, recorded on its own
 * dated path, so the two never get mixed up in the log.
 */
export async function updateDebtAction(
  previous: DebtFormState,
  formData: FormData,
): Promise<DebtFormState> {
  const { engine } = await requireEngine()
  const { debtFormValuesFrom, parseDebtForm } = await import('@/domain')
  const debtId = String(formData.get('debt_id') ?? '')

  const parsed = parseDebtForm(debtFormValuesFrom((name) => formData.get(name)), {
    feeNeedsAccount: (await engine.annualFeePlan()) === null,
  })
  if (!parsed.ok) return { problems: parsed.problems, saved: previous.saved }

  return saveDebt(engine, debtId, parsed.input, formData, previous)
}

/**
 * The quick edit on a row of Debts: only what the row shows, over the debt as
 * it is stored now. Everything else is on the debt's own page.
 */
export async function updateDebtRowAction(previous: DebtFormState, formData: FormData): Promise<DebtFormState> {
  const { engine } = await requireEngine()
  const { annualFeeFor, debtFormValuesFrom, debtFormValuesOf, parseDebtRow } = await import('@/domain')
  const debtId = String(formData.get('debt_id') ?? '')
  const current = (await engine.listDebts()).find((d) => d.id === debtId)
  if (!current) return { problems: [{ field: 'form', message: DEBT_GONE }], saved: previous.saved }

  const stored = debtFormValuesOf(current, annualFeeFor(await engine.annualFees(), debtId))
  const parsed = parseDebtRow(stored, debtFormValuesFrom((name) => formData.get(name)))
  if (!parsed.ok) return { problems: parsed.problems, saved: previous.saved }
  return saveDebt(engine, debtId, parsed.input, formData, previous)
}

const DEBT_GONE = 'That debt is no longer here.'

/**
 * The terms, then the balance on its own dated path. A balance is stated when
 * it was changed, or when a person ticked that it is what the statement says.
 */
async function saveDebt(
  engine: Engine,
  debtId: string,
  input: DebtRowInput & Partial<DebtInput>,
  formData: FormData,
  previous: DebtFormState,
): Promise<DebtFormState> {
  const { cardBalanceCents, DebtDataError } = await import('@/domain')
  const { EngineError } = await import('@/server/engine')
  try {
    const current = (await engine.listDebts()).find((d) => d.id === debtId)
    if (!current) return { problems: [{ field: 'form', message: DEBT_GONE }], saved: previous.saved }
    const { balanceCents, ...terms } = input
    await engine.updateDebt(debtId, terms)
    if (balanceCents !== cardBalanceCents(current) || formData.get('balance_checked') === 'on') {
      await engine.updateDebtBalance({ debtId, balanceCents })
    }
  } catch (error) {
    if (error instanceof DebtDataError || error instanceof EngineError) {
      return { problems: [{ field: 'form', message: error.message }], saved: previous.saved }
    }
    throw error
  }

  afterWrite()
  return { problems: [], saved: previous.saved + 1 }
}

export async function removeDebtAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  await engine.removeDebt(String(formData.get('debt_id')))
  afterWrite()
  redirect('/debts')
}

export async function confirmDebtPaymentAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { parseAmountOrNull } = await import('@/domain')
  const debtId = String(formData.get('debt_id'))

  const amountCents = parseAmountOrNull(formData.get('amount') as string)
  if (amountCents === null || amountCents <= 0) {
    redirect(`/debts/${encodeURIComponent(debtId)}?pay_error=${encodeURIComponent('Enter the amount you paid, like 150.')}`)
  }

  await engine.confirmDebtPayment({ debtId, amountCents: amountCents! })
  afterWrite()
  redirect(`/debts/${encodeURIComponent(debtId)}?paid=1`)
}

/**
 * A balance read off a statement, as opposed to a payment made. This is how a
 * balance that has gone stale gets refreshed, and it stamps today as the date
 * it was last known to be right.
 */
export async function updateDebtBalanceAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { parseAmountOrNull } = await import('@/domain')
  const debtId = String(formData.get('debt_id'))

  const balanceCents = parseAmountOrNull(formData.get('balance') as string)
  if (balanceCents === null || balanceCents < 0) {
    redirect(`/debts?error=${encodeURIComponent('Enter the balance from the statement, like 4,321.00.')}`)
  }

  await engine.updateDebtBalance({ debtId, balanceCents: balanceCents! })
  afterWrite()
  // From This week's "Check the balance" to-do, or the share-out's warning.
  const back = formData.get('back')
  if (back === 'home') redirect('/')
  if (back === 'allocate') redirect('/allocate')
}

export async function setPriorityWeightAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const weight = Number(formData.get('weight'))
  if (Number.isFinite(weight) && weight >= 0 && weight <= 1) {
    await engine.putSetting('priority_weights', weight)
  }
  afterWrite()
}

// ---------------------------------------------------------------- settings

export async function saveAllocationRulesAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { DEFAULT_ALLOCATION_RULES, validateRules, parseAmountToCents } = await import('@/domain')

  const rules = DEFAULT_ALLOCATION_RULES.map((rule) => ({
    ...rule,
    percent: Number(formData.get(`percent_${rule.destination}`) ?? rule.percent),
  }))

  try {
    validateRules(rules)
  } catch (error) {
    redirect(`/settings?error=${encodeURIComponent((error as Error).message)}`)
  }

  await engine.putSetting('allocation_split', rules)

  const buffer = String(formData.get('buffer') ?? '').trim()
  if (buffer) {
    try {
      await engine.putSetting('buffer_amount', parseAmountToCents(buffer))
    } catch {
      redirect('/settings?error=' + encodeURIComponent('That buffer did not look like an amount.'))
    }
  }

  afterWrite()
  redirect('/settings?saved=1')
}

// ---------------------------------------------------------------- spreadsheet import (temporary)

export type SheetImportState =
  | { phase: 'idle'; error?: string }
  | {
      phase: 'preview'
      text: string
      expenses: {
        row: number
        label: string
        account: string
        amountCents: number
        dueDate: string
        /** Already in plain words: "Every 3 weeks". */
        recurrence: string
        repeats: boolean
        openingCents: number
        notes: string[]
      }[]
      debts: {
        row: number
        name: string
        category: string
        balanceCents: number
        balanceAsOf: string | null
        aprBasisPoints: number
        minimum: string
        creditLimitCents: number | null
        notes: string[]
      }[]
      problems: { row: number; message: string }[]
      ignoredColumns: string[]
      accountsToCreate: string[]
    }
  | {
      phase: 'done'
      accountsCreated: string[]
      plansCreated: string[]
      debtsCreated: string[]
      problems: { row: number; message: string }[]
    }

/**
 * Two steps, one action: "check it" parses the paste and shows what would be
 * made and what is thrown away; "import" makes it. The text rides along in
 * the form between the two, so what is imported is exactly what was shown.
 */
export async function sheetImportAction(
  _previous: SheetImportState,
  formData: FormData,
): Promise<SheetImportState> {
  const { engine } = await requireEngine()
  const { parseSheet, formatCents } = await import('@/domain')
  const text = String(formData.get('sheet') ?? '')
  if (text.trim() === '') return { phase: 'idle', error: 'Paste the rows first, header line included.' }

  const existingAccounts = (await engine.listReserveAccounts()).map((a) => a.name)
  const parsed = parseSheet(text, { today: engine.today(), existingAccounts })

  if (formData.get('mode') !== 'import') {
    const minimumOf = (rule: (typeof parsed.debts)[number]['minPaymentRule']) =>
      rule.type === 'fixed'
        ? `${formatCents(rule.amountCents)} a month`
        : rule.type === 'percent'
          ? `interest plus ${(rule.basisPoints / 100).toFixed(2).replace(/\.?0+$/, '')}% of the balance`
          : `interest plus ${(rule.basisPoints / 100).toFixed(2).replace(/\.?0+$/, '')}% of the balance, never below ${formatCents(rule.floorCents)}`
    return {
      phase: 'preview',
      text,
      expenses: parsed.expenses.map((e) => ({
        ...e,
        recurrence: describeRecurrence(e.recurrence),
        repeats: e.recurrence !== null,
      })),
      debts: parsed.debts.map((d) => ({
        row: d.row,
        name: d.name,
        category: d.category,
        balanceCents: d.balanceCents,
        balanceAsOf: d.balanceAsOf,
        aprBasisPoints: d.aprBasisPoints,
        minimum: minimumOf(d.minPaymentRule),
        creditLimitCents: d.creditLimitCents,
        notes: d.notes,
      })),
      problems: parsed.problems,
      ignoredColumns: parsed.ignoredColumns,
      accountsToCreate: parsed.accountsToCreate,
    }
  }

  const result = await engine.importSheet(parsed)
  afterWrite()
  return { phase: 'done', ...result }
}

export async function signOutAction(): Promise<void> {
  const { signOut } = await import('@/auth')
  await signOut({ redirectTo: '/sign-in' })
}

export async function saveNotificationPrefsAction(formData: FormData): Promise<void> {
  const { engine, viewer } = await requireEngine()
  const prefs = await engine.getSetting<Record<string, boolean>>('notification_prefs', {})
  // Muting is per person, keyed by user id: both spouses get everything by
  // default (PRD §8), and one muting themselves must not mute the other.
  await engine.putSetting('notification_prefs', {
    ...prefs,
    [viewer.userId]: formData.get('muted') !== 'on',
  })
  afterWrite()
  redirect('/settings?saved=1')
}

export async function saveTransferRoundingAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { parseAmountOrNull } = await import('@/domain')
  const raw = String(formData.get('round_up') ?? '').trim()
  const cents = raw === '' ? 0 : parseAmountOrNull(raw)
  if (cents === null || cents < 0 || cents > 100_000) {
    redirect(`/settings?error=${encodeURIComponent('Enter the step as an amount, like 10, or 0 for the exact figure.')}`)
  }
  await engine.putSetting('transfer_round_up_cents', cents)
  afterWrite()
  redirect('/settings?saved=1')
}

/**
 * The day the transfer runs (PRD D31). Nothing is stored but the day: every
 * weekly figure counts transfers afresh from it, so saving re-renders the
 * numbers and the steady-transfer to-dos re-issue wherever a figure moved.
 */
export async function saveTransferWeekdayAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const day = Number(formData.get('transfer_weekday'))
  try {
    await engine.setTransferWeekday(day)
  } catch {
    redirect(`/settings?error=${encodeURIComponent('Pick the day of the week the transfer runs.')}`)
  }
  afterWrite()
  redirect('/settings?saved=1')
}

export async function saveNudgeSettingsAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const weeks = Number(formData.get('check_in_nudge_weeks'))
  if (Number.isInteger(weeks) && weeks >= 1 && weeks <= 12) {
    await engine.putSetting('check_in_nudge_weeks', weeks)
  }
  const lead = Number(formData.get('promo_lead_weeks'))
  if (Number.isInteger(lead) && lead >= 1 && lead <= 52) {
    await engine.putSetting('promo_lead_weeks', lead)
  }
  afterWrite()
  redirect('/settings?saved=1')
}

// ---------------------------------------------------------------- equity (PRD §15)

const EQUITY_PATH = '/debts/equity'

/**
 * Back to the page the form is on, with a message when something was refused.
 * A home or vehicle form says which in `back`: Vehicles, the loan's own page,
 * or (nothing said) What could we buy?. The loan and trip a vehicle was being
 * added for stay in the address after a refusal, so the form still has them.
 */
function backFrom(formData: FormData, message: string | null): never {
  const back = formData.get('back')
  // A debt's page says its own `error` and `saved` further down, beside another form.
  const [failed, done] = back === 'debt' ? ['vehicle_error', 'vehicle_saved'] : ['error', 'saved']
  const query = new URLSearchParams(message ? { [failed]: message } : { [done]: '1' })
  if (back === 'vehicles' && message) {
    for (const key of ['loan', 'trip']) {
      const value = String(formData.get(key) ?? '')
      if (value) query.set(key, value)
    }
  }
  const path =
    back === 'vehicles'
      ? '/vehicles'
      : back === 'debt'
        ? `/debts/${encodeURIComponent(String(formData.get('debt_id')))}`
        : EQUITY_PATH
  afterWrite()
  redirect(`${path}?${query}`)
}

/** Back to the trip's dining page. */
function backToDining(tripId: string, message: string | null, anchor: string = ''): never {
  afterWrite()
  redirect(`/trips/${tripId}/dining?${message ? `error=${encodeURIComponent(message)}` : `saved=1${anchor}`}`)
}

/** An engine or domain refusal becomes a message on the page; anything else is a real fault. */
async function refusalOf(run: () => Promise<void>): Promise<string | null> {
  const { AssetDataError } = await import('@/domain')
  const { EngineError } = await import('@/server/engine')
  try {
    await run()
    return null
  } catch (error) {
    if (error instanceof AssetDataError || error instanceof EngineError) return error.message
    throw error
  }
}

/** A vehicle's two mpg boxes (D67): blank is not stated; anything else must be a whole number. */
async function mpgOf(formData: FormData): Promise<{ cityMpg: number | null; highwayMpg: number | null }> {
  const { parseMpgBox, MAX_MPG } = await import('@/domain')
  const city = parseMpgBox(String(formData.get('city_mpg') ?? ''))
  const highway = parseMpgBox(String(formData.get('highway_mpg') ?? ''))
  if (!city.ok || !highway.ok) backFrom(formData, `Enter miles per gallon as a whole number from 1 to ${MAX_MPG}, like 27, or leave it blank.`)
  return { cityMpg: city.ok ? city.mpg : null, highwayMpg: highway.ok ? highway.mpg : null }
}

export async function createAssetAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { parseAmountOrNull, parsePercentOrNull } = await import('@/domain')
  const kind = formData.get('kind') === 'vehicle' ? 'vehicle' : 'home'
  const valueCents = parseAmountOrNull(formData.get('value') as string)
  if (valueCents === null) backFrom(formData, 'Enter what it would sell for, like 425,000.')
  const sellingRaw = String(formData.get('selling_cost') ?? '').trim()
  const sellingCostBasisPoints = sellingRaw === '' ? undefined : parsePercentOrNull(sellingRaw)
  if (sellingCostBasisPoints === null) backFrom(formData, 'Enter the cost of selling as a percent, like 7.')
  const mpg = await mpgOf(formData)

  // A vehicle can be added with its loan and its trip in one go; one that is refused says so, and the vehicle stays.
  const loanId = kind === 'vehicle' ? String(formData.get('loan') ?? '') : ''
  const tripId = kind === 'vehicle' ? String(formData.get('trip') ?? '') : ''
  let id = ''
  const refused = await refusalOf(async () => {
    const made = await engine.createAsset({
      name: String(formData.get('name') ?? ''),
      kind,
      valueCents: valueCents!,
      sellingCostBasisPoints: sellingCostBasisPoints ?? undefined,
      ...mpg,
    })
    id = made.id
  })
  if (refused !== null) backFrom(formData, refused)
  const problems: string[] = []
  if (loanId) problems.push((await refusalOf(() => engine.linkDebtToAsset(loanId, id))) ?? '')
  if (tripId) problems.push((await tripRefusalOf(() => engine.setTripVehicle(tripId, id))).message ?? '')
  const said = problems.filter(Boolean)
  if (said.length === 0) backFrom(formData, null)
  // The vehicle is in: a second press must not add it twice, so the form starts clean.
  afterWrite()
  redirect(`/vehicles?${new URLSearchParams({ error: `The vehicle was added, but not everything was connected: ${said.join(' ')}` })}`)
}

export async function updateAssetAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { parseAmountOrNull, parsePercentOrNull } = await import('@/domain')
  const valueCents = parseAmountOrNull(formData.get('value') as string)
  const sellingCostBasisPoints = parsePercentOrNull(formData.get('selling_cost') as string)
  if (valueCents === null) backFrom(formData, 'Enter what it would sell for, like 425,000.')
  if (sellingCostBasisPoints === null) backFrom(formData, 'Enter the cost of selling as a percent, like 7.')
  // A home's form has no mpg boxes, so it posts none and keeps none.
  const mpg = formData.has('city_mpg') || formData.has('highway_mpg') ? await mpgOf(formData) : {}

  backFrom(
    formData,
    await refusalOf(() =>
      engine.updateAsset(String(formData.get('asset_id')), {
        ...mpg,
        name: String(formData.get('name') ?? ''),
        valueCents: valueCents!,
        sellingCostBasisPoints: sellingCostBasisPoints!,
        state: formData.get('sold') ? 'sold' : 'owned',
      }),
    ),
  )
}

export async function removeAssetAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  backFrom(formData, await refusalOf(() => engine.removeAsset(String(formData.get('asset_id')))))
}

export async function linkDebtToAssetAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const assetId = String(formData.get('asset_id') ?? '')
  backFrom(
    formData,
    await refusalOf(() => engine.linkDebtToAsset(String(formData.get('debt_id')), assetId === '' ? null : assetId)),
  )
}

/** Which trip a vehicle drives, said from the Vehicles page (D67). An empty vehicle takes the car off the trip. */
export async function setTripVehicleAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const vehicleId = String(formData.get('vehicle_id') ?? '')
  const done = await tripRefusalOf(() =>
    engine.setTripVehicle(String(formData.get('trip_id')), vehicleId === '' ? null : vehicleId),
  )
  backFrom(formData, done.message)
}

export async function saveHomeBuyingAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { parseHomeBuyingForm, parsePercentOrNull } = await import('@/domain')
  const field = (name: string) => String(formData.get(name) ?? '')

  const parsed = parseHomeBuyingForm({
    currentHousingPayment: field('current_payment'),
    propertyTaxPercent: field('property_tax'),
    insurancePerYear: field('insurance'),
    mortgageInsurancePercent: field('mortgage_insurance'),
    hoaPerMonth: field('hoa'),
    buyingCostPercent: field('buying_cost'),
    termYears: field('term_years'),
  })
  if (!parsed.ok) backFrom(formData, parsed.message)

  const typed = field('typed_rate').trim()
  const typedBasisPoints = typed === '' ? null : parsePercentOrNull(typed)
  if (typed !== '' && typedBasisPoints === null) backFrom(formData, 'Enter the rate as a percent, like 6.25, or leave it blank.')

  backFrom(
    formData,
    await refusalOf(async () => {
      await engine.setHomeBuyingAssumptions(parsed.assumptions)
      await engine.setTypedMortgageRate(typedBasisPoints)
    }),
  )
}

// ---------------------------------------------------------------- trips (PRD §16)

/** Back to a trip, with a message when something was refused. */
function backToTrip(tripId: string, message: string | null, query: string = 'saved=1'): never {
  afterWrite()
  redirect(message ? `/trips/${tripId}?error=${encodeURIComponent(message)}` : `/trips/${tripId}?${query}`)
}

/**
 * What an action on a page that stays put (`StayForm`) answers: what went
 * wrong, or null. It never redirects, because a redirect jumps to the top.
 */
function stayHere(done: { message: string | null }): string | null {
  afterWrite()
  return done.message
}

/** An engine or domain refusal becomes a message on the page; anything else is a real fault. */
async function tripRefusalOf<T>(run: () => Promise<T>): Promise<{ value: T; message: null } | { value: null; message: string }> {
  const { TripDataError, TripPlanError, MoneyError, DateError } = await import('@/domain')
  const { EngineError } = await import('@/server/engine')
  try {
    return { value: await run(), message: null }
  } catch (error) {
    if (error instanceof TripDataError || error instanceof TripPlanError || error instanceof EngineError || error instanceof MoneyError || error instanceof DateError) {
      return { value: null, message: error.message }
    }
    throw error
  }
}

/** The trip's facts as the form sends them. Who is going is read by the domain (D73): one of our people, or a name. */
async function tripFacts(formData: FormData) {
  const field = (name: string) => String(formData.get(name) ?? '').trim()
  const { tripPicksFromFields } = await import('@/domain')
  // A Driver box sends its row number, so an unticked box (never sent) still lines up with its row.
  const travelers = tripPicksFromFields({
    personIds: formData.getAll('traveler_person').map(String),
    names: formData.getAll('traveler_name').map(String),
    bands: formData.getAll('traveler_band').map(String),
    driverRows: formData.getAll('traveler_driver').map(String),
  })
  return { name: field('name'), startDate: field('start_date'), endDate: field('end_date'), travelers }
}

/** The car picker and the seats box (D67). A bad seats figure is a refusal on the page. */
async function tripCarChoiceOf(formData: FormData) {
  const { parseTripCarChoice } = await import('@/domain')
  return parseTripCarChoice(String(formData.get('car') ?? ''), String(formData.get('car_seats') ?? ''))
}

export async function createTripAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { layoutFromCode } = await import('@/domain')
  const made = await tripRefusalOf(async () => {
    const facts = await tripFacts(formData)
    assertCivilDate(facts.startDate)
    assertCivilDate(facts.endDate)
    const car = await tripCarChoiceOf(formData)
    // Explore's "Plan this" (D55 (7)) carries the days laid out; a code that no longer fits the dates is dropped.
    return engine.createTrip({ ...facts, car, layout: layoutFromCode(facts.startDate, facts.endDate, String(formData.get('layout') ?? '')) })
  })
  if (made.message !== null) {
    afterWrite()
    redirect(`/trips/new?error=${encodeURIComponent(made.message)}`)
  }
  afterWrite()
  redirect(`/trips/${made.value.id}`)
}

export async function updateTripAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const done = await tripRefusalOf(async () => {
    const facts = await tripFacts(formData)
    assertCivilDate(facts.startDate)
    assertCivilDate(facts.endDate)
    await engine.updateTrip(tripId, { ...facts, car: await tripCarChoiceOf(formData) })
  })
  backToTrip(tripId, done.message)
}

export async function retireTripAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const done = await tripRefusalOf(() => engine.retireTrip(tripId))
  if (done.message !== null) backToTrip(tripId, done.message)
  afterWrite()
  redirect('/trips/ours')
}

function variantChoices(formData: FormData) {
  const field = (name: string) => String(formData.get(name) ?? '').trim()
  const promoName = field('promo_name')
  return {
    name: field('name'),
    choices: {
      travel: field('travel') === 'fly' ? ('fly' as const) : ('drive' as const),
      lodging: (['disney_resort', 'dvc_rental', 'rental'].includes(field('lodging')) ? field('lodging') : 'disney_resort') as
        | 'disney_resort'
        | 'dvc_rental'
        | 'rental',
      lightningLane: (['none', 'multi_pass', 'premier'].includes(field('lightning_lane')) ? field('lightning_lane') : 'none') as
        | 'none'
        | 'multi_pass'
        | 'premier',
      dining: field('dining') === 'plan' ? ('plan' as const) : ('out_of_pocket' as const),
      parkDays: Number(field('park_days') || '0'),
      // Ticked, the way's park days follow the trip's days and the number above is not used (D70, proposed).
      parkDaysFollowDays: field('park_days_follow') === 'on',
      promo:
        promoName === ''
          ? null
          : { name: promoName, percent: field('promo_percent'), amount: field('promo_amount'), category: field('promo_category'), bookBy: field('promo_book_by') },
    },
  }
}

async function choicesWithPromotion(raw: ReturnType<typeof variantChoices>['choices']) {
  const { parseAmountOrNull, parsePercentOrNull, TripDataError, TRIP_LINE_CATEGORIES } = await import('@/domain')
  const { promo, ...choices } = raw
  if (!promo) return choices
  const percent = promo.percent === '' ? null : parsePercentOrNull(promo.percent)
  const amount = promo.amount === '' ? null : parseAmountOrNull(promo.amount)
  if (promo.percent !== '' && percent === null) throw new TripDataError('Enter the deal as a percent, like 25.')
  if (promo.amount !== '' && amount === null) throw new TripDataError('Enter the deal as an amount, like 500.')
  const category = promo.category as (typeof TRIP_LINE_CATEGORIES)[number]
  if (!TRIP_LINE_CATEGORIES.includes(category)) throw new TripDataError('Say what the deal applies to.')
  assertCivilDate(promo.bookBy)
  return {
    ...choices,
    promotion: {
      name: promo.name,
      ...(percent !== null ? { percentOffBasisPoints: percent } : {}),
      ...(amount !== null ? { amountOffCents: amount } : {}),
      appliesToCategory: category,
      bookBy: promo.bookBy,
    },
  }
}

export async function addVariantAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const input = variantChoices(formData)
  const done = await tripRefusalOf(async () => {
    await engine.addVariant(tripId, { name: input.name, choices: await choicesWithPromotion(input.choices) })
  })
  backToTrip(tripId, done.message)
}

export async function updateVariantAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const variantId = String(formData.get('variant_id'))
  const input = variantChoices(formData)
  const done = await tripRefusalOf(async () => {
    await engine.updateVariant(tripId, variantId, { name: input.name, choices: await choicesWithPromotion(input.choices) })
  })
  backToTrip(tripId, done.message)
}

export async function removeVariantAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const done = await tripRefusalOf(() => engine.removeVariant(tripId, String(formData.get('variant_id'))))
  backToTrip(tripId, done.message)
}

export async function updateTripLineAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { parseAmountOrNull, TripDataError } = await import('@/domain')
  const tripId = String(formData.get('trip_id'))
  const field = (name: string) => String(formData.get(name) ?? '').trim()
  const done = await tripRefusalOf(async () => {
    const amount = parseAmountOrNull(field('unit_amount'))
    if (amount === null) throw new TripDataError('Enter the figure as an amount, like 185.')
    const quantity = Number(field('quantity') || '1')
    const dueDate = field('due_date')
    assertCivilDate(dueDate)
    const account = field('reserve_account')
    await engine.updateTripLine(tripId, String(formData.get('line_id')), {
      unitAmountCents: field('category') === 'promotion' ? -Math.abs(amount) || 0 : amount,
      quantity: Number.isInteger(quantity) ? quantity : -1,
      dueDate,
      reserveAccountId: account === '' ? null : account,
      note: field('note'),
    })
  })
  backToTrip(tripId, done.message)
}

export async function addTripLineAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { parseAmountOrNull, TripDataError, TRIP_LINE_CATEGORIES } = await import('@/domain')
  const tripId = String(formData.get('trip_id'))
  const field = (name: string) => String(formData.get(name) ?? '').trim()
  const done = await tripRefusalOf(async () => {
    const amount = parseAmountOrNull(field('unit_amount'))
    if (amount === null) throw new TripDataError('Enter the figure as an amount, like 185.')
    const dueDate = field('due_date')
    assertCivilDate(dueDate)
    const category = field('category') as (typeof TRIP_LINE_CATEGORIES)[number]
    if (!TRIP_LINE_CATEGORIES.includes(category)) throw new TripDataError('Pick which part of the trip this is.')
    const quantity = Number(field('quantity') || '1')
    await engine.addTripLine(tripId, String(formData.get('variant_id')), {
      category,
      label: field('label'),
      quantity: Number.isInteger(quantity) ? quantity : -1,
      unitAmountCents: category === 'promotion' ? -Math.abs(amount) || 0 : amount,
      dueDate,
      reserveAccountId: field('reserve_account') === '' ? null : field('reserve_account'),
      note: field('note'),
    })
  })
  backToTrip(tripId, done.message)
}

export async function removeTripLineAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const done = await tripRefusalOf(() => engine.removeTripLine(tripId, String(formData.get('line_id'))))
  backToTrip(tripId, done.message)
}

/**
 * Look the drive up and show it before anything is stored. The figure comes
 * back in the URL for the person to accept; a failure is a message, never
 * a crash (PRD §16).
 */
export async function checkDriveAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { fetchDrive, tripFetchEnabled } = await import('@/server/trip-fetch')
  const tripId = String(formData.get('trip_id'))
  if (!tripFetchEnabled()) {
    backToTrip(tripId, 'Looking things up is switched off on this machine (TRIP_FETCH=off). Type the miles and hours instead.')
  }
  const { homeIsLocated } = await import('@/domain')
  const trip = (await engine.listTrips()).find((t) => t.id === tripId)
  if (!trip) backToTrip(tripId, 'No such trip.')
  if (!trip.home) backToTrip(tripId, 'Set where home is first, under Trips.')
  if (!homeIsLocated(trip.home)) backToTrip(tripId, 'Home has not been found on the map yet, so the drive cannot be looked up. Save the address again under Trips.')
  let drive: Awaited<ReturnType<typeof fetchDrive>> = null
  try {
    drive = await fetchDrive(trip.home, trip.destination, engine.today())
  } catch (error) {
    backToTrip(tripId, `Could not look up the drive: ${(error as Error).message}`)
  }
  if (!drive) backToTrip(tripId, 'The route service did not answer with a drive. Try again later, or type the miles and hours.')
  backToTrip(tripId, null, `drive=${drive.miles}:${drive.minutes}`)
}

// -- what a night costs (D55 (5)): resortings.com pasted and held, and the prices we were quoted

export async function readLodgingPasteAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const done = await tripRefusalOf(() => engine.readLodgingPaste(String(formData.get('text') ?? '')))
  backToTrips(done.message, 'saved=1', '#night-cost')
}

export async function setLodgingPullAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  await engine.setLodgingPullOn(formData.get('on') === 'on')
  backToTrips(null, 'saved=1', '#night-cost')
}

export async function pullLodgingPageAction(): Promise<void> {
  const { engine } = await requireEngine()
  const done = await tripRefusalOf(() => engine.pullLodgingPage())
  const message = done.message ?? (done.value?.unchanged ? 'resortings.com has the same prices as last time, so there is nothing new to keep.' : null)
  backToTrips(message, 'saved=1', '#night-cost')
}

export async function keepLodgingPullAction(): Promise<void> {
  const { engine } = await requireEngine()
  const done = await tripRefusalOf(() => engine.keepLodgingPull())
  backToTrips(done.message, 'saved=1', '#night-cost')
}

export async function discardLodgingPullAction(): Promise<void> {
  const { engine } = await requireEngine()
  await engine.stashLodgingPull(null)
  backToTrips(null, 'saved=1', '#night-cost')
}

// -- Disney's points charts (D66, proposed): read monthly when switched on, held, then kept

export async function setPointsPullAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  await engine.setPointsPullOn(formData.get('on') === 'on')
  backToTrips(null, 'saved=1', '#night-cost')
}

export async function pullPointChartsAction(): Promise<void> {
  const { engine } = await requireEngine()
  const done = await tripRefusalOf(() => engine.pullPointCharts())
  const failed = done.value && done.value.failed.length > 0 ? ` ${done.value.failed.length} could not be read: ${done.value.failed.slice(0, 3).join('; ')}.` : ''
  const message =
    done.message ??
    (done.value && done.value.read === 0
      ? done.value.reread > 0
        ? `Disney's points charts are the same as last time. The ${done.value.reread} waiting to be kept were read again.${failed}`
        : `Disney's points charts are the same as last time, so there is nothing new to keep.${failed}`
      : failed.trim() === ''
        ? null
        : failed.trim())
  backToTrips(message, 'saved=1', '#night-cost')
}

/** The weekly DVC pull's switch on Data collection (D72, proposed): off until the household turns it on. */
export async function setDvcAvailabilityPullAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  await engine.setDvcAvailabilityPullOn(formData.get('on') === 'on')
  backToTrips(null, 'saved=1', '#dvc-api')
}

/** The DVC API test on Data collection (D72, proposed): one plain request, its answer kept raw and summed up on the page. */
export async function testDvcApiAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const done = await tripRefusalOf(async () => {
    const firstNight = String(formData.get('first_night') ?? '')
    const lastNight = String(formData.get('last_night') ?? '')
    assertCivilDate(firstNight)
    assertCivilDate(lastNight)
    const guests = String(formData.get('occupancy') ?? '').trim()
    return engine.testDvcApi({ firstNight, lastNight, occupancy: guests === '' ? undefined : Number(guests) })
  })
  backToTrips(done.message, 'saved=1', '#dvc-api')
}

/** "Test a month" on Data collection (D74, proposed): the 31 nights from the first of next month, kept raw like the test, to see whether a month-wide answer lists each night. */
export async function testDvcApiMonthAction(): Promise<void> {
  const { engine } = await requireEngine()
  const done = await tripRefusalOf(() => engine.testDvcApi(dvcMonthTestQuery(engine.today())))
  backToTrips(done.message, 'saved=1', '#dvc-api')
}

/**
 * "Pull now" on Data collection (D74, proposed): the same pull as Monday's,
 * started in the background so the page answers at once; the card says it
 * is running and, once done, what it did. Never two at once.
 */
export async function pullDvcNowAction(): Promise<void> {
  const { engine, viewer } = await requireEngine()
  const { tripFetchEnabled } = await import('@/server/trip-fetch')
  const message = !tripFetchEnabled()
    ? 'Looking things up is switched off on this machine (TRIP_FETCH=off).'
    : !(await engine.dvcAvailabilityPullOn())
    ? 'Switch on asking the DVC API first.'
    : startDvcPull(viewer.householdId, engine)
      ? null
      : 'A pull is already running. It carries on; this press started nothing new.'
  backToTrips(message, 'saved=1', '#dvc-api')
}

export async function keepPointsPullAction(): Promise<void> {
  const { engine } = await requireEngine()
  const done = await tripRefusalOf(() => engine.keepPointsPull())
  const message = done.message ?? (done.value && done.value.leftOut > 0 ? `${done.value.leftOut} ${done.value.leftOut === 1 ? 'chart or resort was' : 'charts or resorts were'} left out: a check failed or no resort matched.` : null)
  backToTrips(message, 'saved=1', '#night-cost')
}

export async function discardPointsPullAction(): Promise<void> {
  const { engine } = await requireEngine()
  await engine.stashPointsPull(null)
  backToTrips(null, 'saved=1', '#night-cost')
}

export async function typeLodgingQuoteAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { parseAmountToCents } = await import('@/domain')
  const done = await tripRefusalOf(async () => {
    const fromDate = String(formData.get('from_date') ?? '')
    const toDate = String(formData.get('to_date') ?? '')
    assertCivilDate(fromDate)
    assertCivilDate(toDate)
    await engine.typeLodgingQuote({
      stay: String(formData.get('stay') ?? ''),
      fromDate,
      toDate,
      nightlyCents: parseAmountToCents(String(formData.get('nightly') ?? '')),
      note: String(formData.get('note') ?? ''),
    })
  })
  backToTrips(done.message, 'saved=1', '#night-cost')
}

export async function removeLodgingQuoteAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const done = await tripRefusalOf(() => engine.removeLodgingQuote(String(formData.get('quote_id') ?? '')))
  backToTrips(done.message, 'saved=1', '#night-cost')
}

/** The drive from home with no trip (D55): looked up and shown on Trips before it is kept. */
export async function checkHomeDriveAction(): Promise<void> {
  const { engine } = await requireEngine()
  const { fetchDrive, tripFetchEnabled } = await import('@/server/trip-fetch')
  const { homeIsLocated } = await import('@/domain')
  if (!tripFetchEnabled()) backToTrips('Looking things up is switched off on this machine (TRIP_FETCH=off). Type the hours instead.', '', '#explore')
  const home = await engine.homeLocation()
  if (!home) backToTrips('Set where home is first, under Settings.', '', '#explore')
  if (!homeIsLocated(home)) backToTrips('Home has not been found on the map yet, so the drive cannot be looked up. Save the address again.', '', '#explore')
  let drive: Awaited<ReturnType<typeof fetchDrive>> = null
  try {
    drive = await fetchDrive(home, 'wdw', engine.today())
  } catch (error) {
    backToTrips(`Could not look up the drive: ${(error as Error).message}`, '', '#explore')
  }
  if (!drive) backToTrips('The route service did not answer with a drive. Try again later, or type the hours.', '', '#explore')
  backToTrips(null, `drive=${drive.miles}:${drive.minutes}`, '#explore')
}

export async function useHomeDriveAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { TripPlanError } = await import('@/domain')
  const done = await tripRefusalOf(async () => {
    const miles = Number(formData.get('miles'))
    const hours = Number(String(formData.get('hours') ?? '').trim())
    const minutes = formData.has('hours') ? Math.round(hours * 60) : Number(formData.get('minutes'))
    if (!Number.isFinite(minutes) || minutes <= 0) throw new TripPlanError('The drive is a number of hours, like 7.5.')
    await engine.recordHomeDrive({ miles: Math.round(miles), minutes, fetchedOn: engine.today() })
  })
  backToTrips(done.message, 'saved=1', '#explore')
}

export async function useDriveAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const miles = Number(formData.get('miles'))
  const minutes = Number(formData.get('minutes'))
  const done = await tripRefusalOf(() => engine.recordDriveEstimate(tripId, { miles, minutes, fetchedOn: engine.today() }))
  backToTrip(tripId, done.message)
}

export async function checkGasPriceAction(formData: FormData): Promise<void> {
  await requireEngine()
  const { fetchGasPrice, tripFetchEnabled } = await import('@/server/trip-fetch')
  const tripId = String(formData.get('trip_id'))
  if (!tripFetchEnabled()) {
    backToTrip(tripId, 'Looking things up is switched off on this machine (TRIP_FETCH=off). Type a gas price instead.')
  }
  let gas: Awaited<ReturnType<typeof fetchGasPrice>> = null
  try {
    gas = await fetchGasPrice()
  } catch (error) {
    backToTrip(tripId, `Could not look up the gas price: ${(error as Error).message}`)
  }
  if (!gas) backToTrip(tripId, 'FRED did not answer with a gas price. Try again later, or type one.')
  backToTrip(tripId, null, `gas=${gas.centsPerGallon}:${gas.observationDate}`)
}

export async function useGasPriceAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { parseAmountOrNull, TripDataError } = await import('@/domain')
  const tripId = String(formData.get('trip_id'))
  const done = await tripRefusalOf(async () => {
    const cents = parseAmountOrNull(String(formData.get('dollars_per_gallon') ?? ''))
    if (cents === null) throw new TripDataError('Enter the gas price in dollars a gallon, like 3.05.')
    const observationDate = String(formData.get('observation_date') || engine.today())
    assertCivilDate(observationDate)
    await engine.recordGasPrice({ centsPerGallon: cents, observationDate })
  })
  backToTrip(tripId, done.message)
}

/** Add to Plans: the one-way handoff (PRD §16). */
export async function sendToPlansAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const variantId = String(formData.get('variant_id'))
  const account = String(formData.get('reserve_account') ?? '')
  if (account === '') backToTrip(tripId, 'Pick the account the trip saves into.')
  const sent = await tripRefusalOf(() => engine.sendVariantToPlans(tripId, variantId, { defaultAccountId: account }))
  if (sent.message !== null) backToTrip(tripId, sent.message)
  if (!sent.value.ok) backToTrip(tripId, sent.value.problems.map((p) => p.message).join(' '))
  afterWrite()
  redirect(`/packages/${sent.value.packageId}`)
}

export async function saveReferencePricesAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { parseAmountOrNull, parsePercentOrNull, TripDataError } = await import('@/domain')
  const field = (name: string) => String(formData.get(name) ?? '').trim()
  const done = await tripRefusalOf(async () => {
    const current = await engine.referencePrices()
    const next = current.map((price) => {
      const raw = field(`amount_${price.key}`)
      const amount = price.unit === 'percent' ? parsePercentOrNull(raw) : parseAmountOrNull(raw)
      if (amount === null) throw new TripDataError(`"${price.label}" needs a number.`)
      const typedDate = field(`as_of_${price.key}`)
      // A changed figure was checked today unless a date was typed with it.
      const asOf = typedDate !== '' ? typedDate : amount !== price.amountCents ? engine.today() : price.asOf
      assertCivilDate(asOf)
      return { ...price, amountCents: amount, asOf, sourceUrl: field(`source_${price.key}`) || null }
    })
    await engine.setReferencePrices(next)
  })
  afterWrite()
  redirect(done.message ? `/trips/settings?error=${encodeURIComponent(done.message)}#figures` : '/trips/settings?saved=1#figures')
}

/**
 * Where home is (D24): the address as typed, found on the map once when it
 * is saved. A lookup that fails, or is switched off, still saves the address
 * and says the drive will wait.
 */
export async function saveHomeAddressAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { geocodeAddress, tripFetchEnabled } = await import('@/server/trip-fetch')
  const address = String(formData.get('address') ?? '').trim()
  const backToTrips = (message: string | null, query: string = 'saved=1'): never => {
    afterWrite()
    redirect(message ? `/trips/settings?error=${encodeURIComponent(message)}#home` : `/trips/settings?${query}#home`)
  }
  if (!address) backToTrips('Type the address home is at.')
  let geocode: Awaited<ReturnType<typeof geocodeAddress>> = null
  let problem: string | null = null
  if (!tripFetchEnabled()) {
    problem = 'Looking things up is switched off on this machine (TRIP_FETCH=off), so home could not be found on the map.'
  } else {
    try {
      geocode = await geocodeAddress(address)
      if (!geocode) problem = 'The map service could not find that address. Check it and save again.'
    } catch (error) {
      problem = `Could not find home on the map: ${(error as Error).message}`
    }
  }
  const done = await tripRefusalOf(() => engine.setHomeAddress({ address, geocode, geocodedOn: engine.today() }))
  if (done.message !== null) backToTrips(done.message)
  if (problem) backToTrips(`The address is saved. ${problem} The drive cannot be looked up until it resolves.`)
  backToTrips(null, 'saved=home')
}

export async function saveBlackoutDatesAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const froms = formData.getAll('blackout_from').map(String)
  const tos = formData.getAll('blackout_to').map(String)
  const labels = formData.getAll('blackout_label').map(String)
  const done = await tripRefusalOf(async () => {
    const ranges = froms
      .map((from, i) => ({ from: from.trim(), to: (tos[i] ?? '').trim(), label: (labels[i] ?? '').trim() }))
      .filter((r) => r.from !== '' || r.to !== '' || r.label !== '')
    for (const r of ranges) {
      assertCivilDate(r.from)
      assertCivilDate(r.to || r.from)
    }
    await engine.setBlackoutDates(ranges.map((r) => ({ ...r, to: r.to || r.from })))
  })
  afterWrite()
  redirect(done.message ? `/trips/preferences?error=${encodeURIComponent(done.message)}#blackout` : '/trips/preferences?saved=1#blackout')
}

// -- planning a trip (D22, D23)

export async function useWeekAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const start = String(formData.get('start_date') ?? '')
  const done = await tripRefusalOf(async () => {
    assertCivilDate(start)
    await engine.shiftTrip(tripId, start)
  })
  backToTrip(tripId, done.message)
}

/**
 * Save a day. A park picked by hand that differs from what the day was
 * marks the day as the person's pick (D32), so the park plan keeps it;
 * "Let the plan choose" (park "plan") clears that mark and leaves the park
 * as it is until the plan is used.
 */
export async function updateTripDayAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { TRIP_PARKS } = await import('@/domain')
  const tripId = String(formData.get('trip_id'))
  const picked = String(formData.get('park') ?? '')
  const was = String(formData.get('park_was') ?? '')
  const park = picked as (typeof TRIP_PARKS)[number]
  const chosen = picked === 'plan' ? false : TRIP_PARKS.includes(park) && picked !== was ? true : undefined
  const done = await tripRefusalOf(() =>
    engine.updateTripDay(tripId, String(formData.get('day_id')), {
      park: TRIP_PARKS.includes(park) ? park : undefined,
      plan: { notes: String(formData.get('notes') ?? ''), ropeDrop: formData.get('rope_drop') === 'on', ...(chosen === undefined ? {} : { parkChosen: chosen }) },
    }),
  )
  backToTrip(tripId, done.message, `saved=1#day-${String(formData.get('day_id'))}`)
}

/** "Let the plan choose" on a day that was the person's pick: the park stays until the plan is used. */
export async function letPlanChooseDayAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const dayId = String(formData.get('day_id'))
  const done = await tripRefusalOf(() => engine.updateTripDay(tripId, dayId, { plan: { parkChosen: false } }))
  backToTrip(tripId, done.message, `saved=1#day-${dayId}`)
}

/**
 * "Use this plan" (D32): the proposal the page showed travels as
 * "dayId:park" fields, the engine derives it afresh and writes only when
 * the two agree, so nothing stale lands.
 */
async function applyShownPlan(formData: FormData) {
  const { engine } = await requireEngine()
  const { isPlannedPlace, TRIP_PARKS } = await import('@/domain')
  const tripId = String(formData.get('trip_id'))
  const shown: { dayId: string; park: PlannedPlace }[] = []
  for (const v of formData.getAll('assignment')) {
    const [dayId, park] = String(v).split(':')
    const place = TRIP_PARKS.find((p) => p === park)
    if (dayId && place && isPlannedPlace(place)) shown.push({ dayId, park: place })
  }
  return tripRefusalOf(() => engine.applyParkDayPlan(tripId, shown))
}

export async function applyParkDayPlanAction(formData: FormData): Promise<void> {
  const done = await applyShownPlan(formData)
  backToTrip(String(formData.get('trip_id')), done.message, 'saved=1#days')
}

/** The same on the parks page, which stays where it is. */
export async function applyParkDayPlanHereAction(formData: FormData): Promise<string | null> {
  return stayHere(await applyShownPlan(formData))
}

/** How much each park matters on this trip: must do, would like, or skip. */
export async function saveParkPrioritiesAction(formData: FormData): Promise<string | null> {
  const { engine } = await requireEngine()
  const { parkPrioritiesFromFields } = await import('@/domain')
  const tripId = String(formData.get('trip_id'))
  const done = await tripRefusalOf(async () => {
    const priorities = parkPrioritiesFromFields((park) => {
      const sent = formData.get(`priority_${park}`)
      return typeof sent === 'string' ? sent : null
    }, await engine.parkPriorities(tripId))
    const typed = String(formData.get('park_days') ?? '').trim()
    // Only a number the person changed is theirs; the usual one shown stays the usual one.
    if (typed !== String(formData.get('park_days_was') ?? '')) await engine.setParkDaysWanted(tripId, typed === '' ? null : Number(typed))
    await engine.setParkPriorities(tripId, priorities)
  })
  return stayHere(done)
}

/** "This is what we're doing": the dates and hotels, then straight on to planning the days. */
export async function lockInTripAction(_was: FormState, formData: FormData): Promise<FormState> {
  const { engine } = await requireEngine()
  const { parkDataFetchEnabled } = await import('@/server/park-fetch')
  const { TripPlanError } = await import('@/domain')
  const tripId = String(formData.get('trip_id'))
  const column = (name: string) => formData.getAll(name).map((v) => String(v).trim())
  const [names, ins, outs] = [column('stay_name'), column('stay_in'), column('stay_out')]
  const done = await tripRefusalOf(async () => {
    const startDate = String(formData.get('start_date') ?? '')
    const endDate = String(formData.get('end_date') ?? '')
    assertCivilDate(startDate)
    assertCivilDate(endDate)
    const stays = names.map((name, i) => ({ name, checkIn: ins[i] ?? '', checkOut: outs[i] ?? '' }))
      // The check-in is filled in for them, so a box with only that is one nobody used.
      .filter((s) => s.name !== '' || s.checkOut !== '')
    for (const s of stays) {
      if (!s.checkIn || !s.checkOut) throw new TripPlanError(`${s.name || 'A hotel'} needs a check-in and a check-out day.`)
      assertCivilDate(s.checkIn)
      assertCivilDate(s.checkOut)
    }
    await engine.lockInTrip(tripId, { startDate, endDate, stays })
  })
  if (done.message !== null) return { problems: [{ path: '', message: done.message }] }
  afterWrite()
  redirect(`/trips/${tripId}/parks?saved=1`)
}

/** "Open it up again": the dates can move once more. */
export async function unlockTripAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const done = await tripRefusalOf(() => engine.unlockTrip(tripId))
  backToTrip(tripId, done.message)
}

/** Where a day is spent, picked on the parks page: a park, a rest day, Disney Springs and so on. The person's pick, kept and planned around. */
export async function pickParkAction(formData: FormData): Promise<string | null> {
  const { engine } = await requireEngine()
  const { TRIP_PARKS, TripPlanError } = await import('@/domain')
  const tripId = String(formData.get('trip_id'))
  const dayId = String(formData.get('day_id'))
  const done = await tripRefusalOf(async () => {
    const park = TRIP_PARKS.find((p) => p === formData.get('park'))
    if (!park) throw new TripPlanError('Pick a park, or what the day is instead.')
    const how = (['only', 'first', 'then', 'drop'] as const).find((h) => h === formData.get('how')) ?? 'only'
    await engine.pickDayPark(tripId, dayId, park, how, TRIP_PARKS.find((p) => p === formData.get('then')) ?? null)
  })
  return stayHere(done)
}

/** "Yes, move it" on the parks page. */
export async function moveParkAction(formData: FormData): Promise<string | null> {
  const { engine } = await requireEngine()
  const { TRIP_PARKS, TripPlanError } = await import('@/domain')
  const tripId = String(formData.get('trip_id'))
  const dayId = String(formData.get('day_id'))
  const done = await tripRefusalOf(async () => {
    const park = TRIP_PARKS.find((p) => p === formData.get('park'))
    if (!park) throw new TripPlanError('Pick a park to move.')
    await engine.moveDayPark(tripId, park, String(formData.get('from_day_id')), dayId)
  })
  return stayHere(done)
}

/** The lock and undo icons beside a day on the parks page. The page stays where it is. */
export async function holdDayAction(formData: FormData): Promise<string | null> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const dayId = String(formData.get('day_id'))
  const what = formData.get('what')
  const done = await tripRefusalOf(() => (what === 'undo' ? engine.clearTripDay(tripId, dayId) : engine.lockTripDay(tripId, dayId, what === 'lock')))
  return stayHere(done)
}

/** "Yes, swap them" on the parks page. Each `swap` is a day and the parks the page showed on it. */
export async function swapParksAction(formData: FormData): Promise<string | null> {
  const { engine } = await requireEngine()
  const { TripPlanError } = await import('@/domain')
  const tripId = String(formData.get('trip_id'))
  const done = await tripRefusalOf(async () => {
    const [a, b] = formData.getAll('swap').map((v) => {
      const [dayId = '', parks = ''] = String(v).split(':')
      return { dayId, now: parks.split(',') }
    })
    if (!a || !b) throw new TripPlanError('Pick two days to swap.')
    await engine.swapDayParks(tripId, [a, b])
  })
  return stayHere(done)
}

/** "Do you have Park Hopper?" on the parks page, for this trip. */
export async function setTripParkHopperAction(formData: FormData): Promise<string | null> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const done = await tripRefusalOf(() => engine.setTripParkHopper(tripId, formData.get('park_hopper') === 'yes'))
  return stayHere(done)
}

/** "It's booked" on the parks page: one Lightning Lane bought for the day, as an ordinary reservation that holds the day at its park. A day can have several. */
export async function bookedLightningLaneAction(formData: FormData): Promise<string | null> {
  const { engine } = await requireEngine()
  const { parseAmountOrNull, purchaseName, THEME_PARKS, TripPlanError } = await import('@/domain')
  const tripId = String(formData.get('trip_id'))
  const date = String(formData.get('date') ?? '')
  const done = await tripRefusalOf(async () => {
    assertCivilDate(date)
    const park = THEME_PARKS.find((p) => p === formData.get('park'))
    if (!park) throw new TripPlanError('Pick the park the Lightning Lane is for.')
    const pass = (['multi_pass', 'single_pass', 'premier'] as const).find((p) => p === formData.get('pass'))
    if (!pass) throw new TripPlanError('Say which Lightning Lane it is: Multi Pass, Single Pass or Premier Pass.')
    const typed = String(formData.get('per_person') ?? '').trim()
    const perPersonCents = typed === '' ? null : parseAmountOrNull(typed)
    if (typed !== '' && perPersonCents === null) throw new TripPlanError('Enter the cost per person as an amount, like 35.')
    await engine.addReservation(tripId, {
      date,
      time: null,
      kind: 'lightning_lane',
      name: purchaseName(pass, String(formData.get('ride') ?? '')),
      park,
      confirmation: String(formData.get('confirmation') ?? '').trim() || null,
      party: Number(formData.get('party') ?? '1'),
      perPersonCents,
      lineId: null,
      note: null,
    })
  })
  return stayHere(done)
}

/** "Watch for a table": SupaPark alerts the family itself. Offered only with the household's own key, which nothing else needs. */
export async function watchTableAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { supaParkKey, watchForTable } = await import('@/server/park-fetch')
  const field = (name: string) => String(formData.get(name) ?? '').trim()
  const tripId = field('trip_id')
  const key = supaParkKey()
  if (!key) backToDining(tripId, 'There is no SupaPark key on this machine.')
  // Only a restaurant and a day the page shows, for a party SupaPark can seat at one table.
  const view = await engine.diningView(tripId)
  const day = view?.days.find((d) => d.dayId === field('day_id'))
  const table = day && [...day.inParks.flatMap((g) => g.tables), ...day.outside].find((t) => t.slug === field('restaurant'))
  if (!day || !table) backToDining(tripId, 'That day or restaurant is no longer on this page. Have another look.')
  const partySize = Number(field('party'))
  if (!Number.isInteger(partySize) || partySize < 1 || partySize > 10) backToDining(tripId, 'SupaPark watches for a table for 1 to 10 people.')
  const problem = await watchForTable({ restaurant: table.slug, date: day.date, partySize }, key)
  if (problem) backToDining(tripId, `No watch was set. ${problem}`)
  redirect(`/trips/${tripId}/dining?watching=${encodeURIComponent(table.name)}#day-${day.dayId}`)
}

/** "Read it now" on the dining page: SupaPark's figures, when today's are not here yet. */
export async function readDiningAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { parkDataFetchEnabled } = await import('@/server/park-fetch')
  const { checkDining } = await import('@/server/dining-check')
  const tripId = String(formData.get('trip_id'))
  if (!parkDataFetchEnabled()) backToDining(tripId, 'Looking things up is switched off on this machine (PARK_DATA_FETCH=off).')
  const { problem } = await checkDining(engine, { now: true })
  backToDining(tripId, problem ? `The dining figures could not be read. ${problem}.` : null)
}

export async function typeCrowdLevelAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { TRIP_PARKS, TripPlanError } = await import('@/domain')
  const tripId = String(formData.get('trip_id'))
  const done = await tripRefusalOf(async () => {
    const date = String(formData.get('date') ?? '')
    assertCivilDate(date)
    const park = String(formData.get('park') ?? '') as (typeof TRIP_PARKS)[number]
    if (!TRIP_PARKS.includes(park)) throw new TripPlanError('Pick which park this is for.')
    const level = Number(String(formData.get('level') ?? ''))
    await engine.typeCrowdLevel(tripId, { date, park, level: Number.isInteger(level) ? level : -1 })
  })
  backToTrip(tripId, done.message)
}

/**
 * "Check how busy": pull the crowd calendar for the trip's months and hold
 * what came back for the person to look at. Nothing is a crowd level until
 * they keep it. Every source's failure is a line on the screen.
 */
export async function checkCrowdsAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { tripFetchEnabled } = await import('@/server/trip-fetch')
  const { monthsOf } = await import('@/domain')
  const tripId = String(formData.get('trip_id'))
  if (!tripFetchEnabled()) {
    backToTrip(tripId, 'Looking things up is switched off on this machine (TRIP_FETCH=off). Type how busy each day is instead.')
  }
  const trip = (await engine.listTrips()).find((t) => t.id === tripId)
  if (!trip) backToTrip(tripId, 'No such trip.')
  const outcome = await engine.checkCrowds({ destination: trip.destination, months: monthsOf(trip) })
  if (!outcome.ok) backToTrip(tripId, `No crowd calendar could be read. ${outcome.notes.join(' ')} Type how busy each day is instead.`)
  backToTrip(tripId, null, 'crowds=1')
}

/** A crowd pull is kept or put aside from a trip, or from the calendar on /trips when no trip is named. */
export async function keepCrowdPullAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id') ?? '')
  const done = await tripRefusalOf(() => engine.keepCrowdPull())
  if (!tripId) backToTrips(done.message, monthQuery(formData), '#calendar')
  backToTrip(tripId, done.message)
}

export async function discardCrowdPullAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id') ?? '')
  await engine.stashCrowdPull(null)
  if (!tripId) backToTrips(null, monthQuery(formData), '#calendar')
  backToTrip(tripId, null)
}

function monthQuery(formData: FormData): string {
  const month = String(formData.get('month') ?? '')
  return /^\d{4}-\d{2}$/.test(month) ? `month=${month}` : 'saved=1'
}

function reservationFields(formData: FormData) {
  const field = (name: string) => String(formData.get(name) ?? '').trim()
  return {
    date: field('date'),
    time: field('time') || null,
    kind: field('kind'),
    name: field('name'),
    park: field('park') || null,
    confirmation: field('confirmation') || null,
    party: field('party'),
    perPerson: field('per_person'),
    lineId: field('line_id') || null,
    note: field('note') || null,
  }
}

async function reservationInput(formData: FormData) {
  const { parseAmountOrNull, RESERVATION_KINDS, TRIP_PARKS, TripPlanError } = await import('@/domain')
  const f = reservationFields(formData)
  assertCivilDate(f.date)
  const kind = f.kind as (typeof RESERVATION_KINDS)[number]
  if (!RESERVATION_KINDS.includes(kind)) throw new TripPlanError('Say what kind of reservation this is.')
  const park = f.park as (typeof TRIP_PARKS)[number] | null
  if (park !== null && !TRIP_PARKS.includes(park)) throw new TripPlanError('That is not a park this planner knows.')
  const perPersonCents = f.perPerson === '' ? null : parseAmountOrNull(f.perPerson)
  if (f.perPerson !== '' && perPersonCents === null) throw new TripPlanError('Enter the cost per person as an amount, like 65.')
  const party = Number(f.party || '1')
  return {
    date: f.date,
    time: f.time,
    kind,
    name: f.name,
    park,
    confirmation: f.confirmation,
    party: Number.isInteger(party) ? party : -1,
    perPersonCents,
    lineId: f.lineId,
    note: f.note,
  }
}

export async function addReservationAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const done = await tripRefusalOf(async () => {
    await engine.addReservation(tripId, await reservationInput(formData))
  })
  if (formData.get('back') === 'dining') backToDining(tripId, done.message, `#day-${String(formData.get('day_id'))}`)
  backToTrip(tripId, done.message, 'saved=1#reservations')
}

export async function updateReservationAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const done = await tripRefusalOf(async () => {
    await engine.updateReservation(tripId, String(formData.get('reservation_id')), await reservationInput(formData))
  })
  backToTrip(tripId, done.message, 'saved=1#reservations')
}

async function takeOffReservation(formData: FormData) {
  const { engine } = await requireEngine()
  return tripRefusalOf(() => engine.removeReservation(String(formData.get('trip_id')), String(formData.get('reservation_id'))))
}

export async function removeReservationAction(formData: FormData): Promise<void> {
  const done = await takeOffReservation(formData)
  const tripId = String(formData.get('trip_id'))
  if (formData.get('back') === 'dining') backToDining(tripId, done.message, `#day-${String(formData.get('day_id'))}`)
  backToTrip(tripId, done.message, 'saved=1#reservations')
}

/** "Not booked after all" on the parks page, which stays where it is. */
export async function removeReservationHereAction(formData: FormData): Promise<string | null> {
  return stayHere(await takeOffReservation(formData))
}

async function taskInput(formData: FormData) {
  const { TASK_KINDS, TripPlanError } = await import('@/domain')
  const field = (name: string) => String(formData.get(name) ?? '').trim()
  const kind = field('kind') as (typeof TASK_KINDS)[number]
  if (!TASK_KINDS.includes(kind)) throw new TripPlanError('Say what kind of to-do this is.')
  const dueOn = field('due_on')
  assertCivilDate(dueOn)
  return { kind, label: field('label'), dueOn, link: field('link') || null, lineId: field('line_id') || null }
}

export async function addTaskAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const done = await tripRefusalOf(async () => {
    await engine.addTask(tripId, await taskInput(formData))
  })
  backToTrip(tripId, done.message, 'saved=1#to-do')
}

export async function updateTaskAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const done = await tripRefusalOf(async () => {
    await engine.updateTask(tripId, String(formData.get('task_id')), await taskInput(formData))
  })
  backToTrip(tripId, done.message, 'saved=1#to-do')
}

/** One tap: done, or not done after all. Also used from the home screen. */
export async function toggleTaskAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const taskId = String(formData.get('task_id'))
  const done = await tripRefusalOf(() => (formData.get('done') === '1' ? engine.untickTask(tripId, taskId) : engine.tickTask(tripId, taskId)))
  if (formData.get('back') === 'home') {
    afterWrite()
    redirect(done.message ? `/trips/${tripId}?error=${encodeURIComponent(done.message)}` : '/')
  }
  backToTrip(tripId, done.message, 'saved=1#to-do')
}

export async function removeTaskAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const done = await tripRefusalOf(() => engine.removeTask(tripId, String(formData.get('task_id'))))
  backToTrip(tripId, done.message, 'saved=1#to-do')
}

export async function rebuildTimelineAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const done = await tripRefusalOf(() => engine.rebuildTimeline(tripId))
  backToTrip(tripId, done.message, 'saved=1#to-do')
}

// -- when to go (D25-D27): the school calendar, the best weeks, what DVC brokers have

/** Which Trips page each section lives on (D69): the anchor names the section, and the page is the tab that holds it. */
const TRIPS_PAGE_OF: Record<string, string> = {
  '#night-cost': '/trips/data',
  '#dvc-api': '/trips/data',
  '#park-data': '/trips/data',
  '#arrived': '/trips/data',
  '#school': '/trips/settings',
  '#home': '/trips/settings',
  '#figures': '/trips/settings',
  '#best-weeks': '/trips/preferences',
  '#usual-party': '/trips/preferences',
  '#blackout': '/trips/preferences',
}

/** Back to the Trips page that holds the section, with a message when something was refused, and an anchor to land on. The calendar's park-data pulls are kept and refreshed on Data collection. */
function backToTrips(message: string | null, query: string = 'saved=1', anchor: string = ''): never {
  afterWrite()
  const landing = anchor === '#calendar' ? '#park-data' : anchor
  const page = TRIPS_PAGE_OF[landing] ?? '/trips'
  redirect(message ? `${page}?error=${encodeURIComponent(message)}${landing}` : `${page}?${query}${landing}`)
}

export async function addSchoolDayOffAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const done = await tripRefusalOf(async () => {
    const date = String(formData.get('date') ?? '')
    assertCivilDate(date)
    await engine.addSchoolDayOff({ date, label: String(formData.get('label') ?? ''), schoolYear: String(formData.get('school_year') ?? '') || null })
  })
  backToTrips(done.message, 'saved=1', '#school')
}

/**
 * A school year's first and last day of school (D59 (1)). Only an end the
 * person changed is sent: an unchanged box keeps whatever is there, typed or
 * from a feed; an emptied one takes the day back.
 */
export async function saveSchoolYearDaysAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const done = await tripRefusalOf(async () => {
    const end = (field: 'first_day' | 'last_day'): CivilDate | null | undefined => {
      const value = String(formData.get(field) ?? '').trim()
      if (value === String(formData.get(`${field}_was`) ?? '').trim()) return undefined
      if (value === '') return null
      assertCivilDate(value)
      return value
    }
    await engine.setSchoolYearDays({ schoolYear: String(formData.get('school_year') ?? ''), first: end('first_day'), last: end('last_day') })
  })
  backToTrips(done.message, 'saved=1', '#school')
}

export async function removeSchoolDayOffAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const done = await tripRefusalOf(() => engine.removeSchoolDayOff(String(formData.get('day_off_id'))))
  backToTrips(done.message, 'saved=1', '#school')
}

export async function saveSchoolCalendarSourcesAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { SCHOOL_CALENDAR_SOURCE_KINDS, TripPlanError } = await import('@/domain')
  const labels = formData.getAll('source_label').map(String)
  const urls = formData.getAll('source_url').map(String)
  const kinds = formData.getAll('source_kind').map(String)
  const done = await tripRefusalOf(async () => {
    const sources = labels
      .map((label, i) => ({ label: label.trim(), url: (urls[i] ?? '').trim(), kind: (kinds[i] ?? '').trim() }))
      .filter((s) => s.label !== '' || s.url !== '')
      .map((s) => {
        const kind = s.kind as (typeof SCHOOL_CALENDAR_SOURCE_KINDS)[number]
        if (!SCHOOL_CALENDAR_SOURCE_KINDS.includes(kind)) throw new TripPlanError(`Say what kind of thing "${s.label || s.url}" links to.`)
        return { label: s.label, url: s.url, kind }
      })
    await engine.setSchoolCalendarSources(sources)
  })
  backToTrips(done.message, 'saved=1', '#school')
}

/**
 * "Read it" on a calendar source (D25). What was read waits on the
 * Trips page for the person to keep or not.
 */
export async function readSchoolCalendarSourceAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { tripFetchEnabled } = await import('@/server/trip-fetch')
  const index = Number(formData.get('source_index'))
  if (!tripFetchEnabled()) backToTrips('Looking things up is switched off on this machine (TRIP_FETCH=off). Type the days off instead.', 'saved=1', '#school')
  const done = await tripRefusalOf(() => engine.readSchoolCalendarSource(index))
  if (done.message !== null) backToTrips(done.message, 'saved=1', '#school')
  if (!done.value.ok) backToTrips(`Nothing could be read. ${done.value.notes.join(' ')}`, 'saved=1', '#school')
  backToTrips(null, 'read=1', '#school')
}

export async function keepSchoolCalendarAction(): Promise<void> {
  const { engine } = await requireEngine()
  const done = await tripRefusalOf(() => engine.keepSchoolCalendar())
  backToTrips(done.message, 'saved=1', '#school')
}

export async function discardSchoolCalendarAction(): Promise<void> {
  const { engine } = await requireEngine()
  await engine.stashSchoolCalendar(null)
  backToTrips(null, 'saved=1', '#school')
}

export async function saveWeekSettingsAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { TripPlanError, stayFromKey } = await import('@/domain')
  const done = await tripRefusalOf(async () => {
    const number = (name: string) => {
      const raw = String(formData.get(name) ?? '').trim()
      const n = Number(raw)
      if (raw === '' || !Number.isFinite(n)) throw new TripPlanError('Every weight and the horizon need a number.')
      return n
    }
    await engine.setHorizonMonths(number('horizon_months'))
    await engine.setWeekWeights({ busy: number('weight_busy'), price: number('weight_price'), school: number('weight_school') })
    if (formData.has('park_days_min')) {
      // The family's usual shape (D55 (2)); a blank easy stretch is two hours a driver. Drivers are ticked on each person now, so the old count stays as saved.
      const whole = (name: string, words: string) => {
        const n = Number(String(formData.get(name) ?? '').trim())
        if (!Number.isInteger(n)) throw new TripPlanError(words)
        return n
      }
      const stretch = String(formData.get('easy_stretch_hours') ?? '').trim()
      const hours = Number(stretch)
      if (stretch !== '' && !Number.isFinite(hours)) throw new TripPlanError('An easy stretch is a number of hours, like 4 or 3.5, or blank.')
      const shape = await engine.tripShape()
      await engine.setTripShape({
        ...shape,
        parkDaysMin: whole('park_days_min', 'Park days are whole numbers.'),
        parkDaysMax: whole('park_days_max', 'Park days are whole numbers.'),
        easyStretchMinutes: stretch === '' ? null : Math.round(hours * 60),
        splitWhenFree: formData.get('split_when_free') === 'on',
        stay: formData.has('stay') ? stayFromKey(String(formData.get('stay'))) : shape.stay,
      })
    }
  })
  backToTrips(done.message, 'saved=1', '#best-weeks')
}

/**
 * Who usually goes and what they usually add (D68, proposed; D73 for the
 * people): each person's name, ticket band, Driver box and account, Park Hopper for the party (or person by
 * person), Memory Maker, and Lightning Lane park by park. The domain reads the form and refuses what is not a
 * party.
 */
export async function saveUsualPartyAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { usualPeopleFromFields, tripAddOnsFromFields } = await import('@/domain')
  const done = await tripRefusalOf(async () => {
    // Each row is one of our people (D73): its id (empty for someone new), name, ticket and account.
    const party = usualPeopleFromFields(
      {
        personIds: formData.getAll('party_person').map(String),
        names: formData.getAll('party_name').map(String),
        bands: formData.getAll('party_band').map(String),
        accounts: formData.getAll('party_account').map(String),
        hopperRows: formData.getAll('party_hopper').map(String),
        driverRows: formData.getAll('party_driver').map(String),
      },
      await engine.householdMembers(),
    )
    const addOns = tripAddOnsFromFields({
      memoryMaker: formData.get('memory_maker') === 'on',
      parkHopper: String(formData.get('park_hopper') ?? ''),
      lightningLane: (park) => String(formData.get(`lightning_lane_${park}`) ?? ''),
    })
    await engine.setUsualParty(party)
    await engine.setTripAddOns(addOns)
  })
  backToTrips(done.message, 'saved=1', '#usual-party')
}

/** "Use these dates" on a best week (D25): the same length moves the trip whole; a long weekend sets both ends. */
export async function useDatesAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const done = await tripRefusalOf(async () => {
    const startDate = String(formData.get('start_date') ?? '')
    const endDate = String(formData.get('end_date') ?? '')
    assertCivilDate(startDate)
    assertCivilDate(endDate)
    await engine.useDates(tripId, { startDate, endDate })
  })
  backToTrip(tripId, done.message)
}

/**
 * "Check what DVC brokers have" (D26). What
 * came back waits on the trip screen for the person to keep or not.
 */
export async function checkDvcListingsAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { tripFetchEnabled } = await import('@/server/trip-fetch')
  const tripId = String(formData.get('trip_id'))
  if (!tripFetchEnabled()) backToTrip(tripId, 'Looking things up is switched off on this machine (TRIP_FETCH=off).')
  const done = await tripRefusalOf(() => engine.checkDvcListings(tripId))
  if (done.message !== null) backToTrip(tripId, done.message)
  if (!done.value.ok) backToTrip(tripId, `No broker page could be read. ${done.value.notes.join(' ')}`)
  backToTrip(tripId, null, 'dvc=1')
}

/**
 * "Refresh park data" (D29): the weather, the park hours and the crowd
 * outlook, pulled now and stored as they arrive -- reference data, not a
 * person's fact, so nothing waits to be kept. What each source said comes
 * back as a line on the screen.
 */
/**
 * "Check now" on the in-park page: ask the wait feed once and come back to
 * the same day and park. The page says what each posting's age is, so this
 * only says when the feed could not be reached.
 */
export async function checkWaitsAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { parkDataFetchEnabled } = await import('@/server/park-fetch')
  const { checkWaits } = await import('@/server/wait-check')
  const query = new URLSearchParams()
  for (const key of ['date', 'park']) {
    const value = String(formData.get(key) ?? '')
    if (value) query.set(key, value)
  }
  if (parkDataFetchEnabled()) {
    const done = await checkWaits(engine)
    query.set('checked', done.failed ? 'failed' : 'yes')
  }
  redirect(`/trips/${encodeURIComponent(String(formData.get('trip_id') ?? ''))}/today?${query}#waits`)
}

/** "Read them now" on Data collection: the past year's crowds and Thrill Data, in the background; the page follows along. */
export async function readCrowdsNowAction(): Promise<void> {
  const { engine } = await requireEngine()
  const { parkDataFetchEnabled } = await import('@/server/park-fetch')
  const { tripFetchEnabled } = await import('@/server/trip-fetch')
  const wanted = { past: parkDataFetchEnabled(), calendar: tripFetchEnabled() }
  if (!wanted.past && !wanted.calendar) backToTrips('Looking things up is switched off on this machine (PARK_DATA_FETCH=off, TRIP_FETCH=off).', '', '#arrived')
  // A press while one is going starts nothing: the page already shows it.
  if (crowdRun()?.finishedAt !== null) void runCrowds(engine, wanted).catch((error) => console.error('[crowds] failed:', error))
  backToTrips(null, '', '#arrived')
}

export async function refreshParkDataAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const { parkDataFetchEnabled } = await import('@/server/park-fetch')
  const { tripFetchEnabled } = await import('@/server/trip-fetch')
  const { shiftMonth } = await import('@/domain')
  const tripId = String(formData.get('trip_id') ?? '')
  const month = String(formData.get('month') ?? '')
  const back = (message: string | null, query: string) => (tripId ? backToTrip(tripId, message, query) : backToTrips(message, query, '#calendar'))
  const query = new URLSearchParams()
  if (/^\d{4}-\d{2}$/.test(month)) query.set('month', month)
  if (!parkDataFetchEnabled()) back('Looking up park data is switched off on this machine (PARK_DATA_FETCH=off).', query.toString())
  const done = await engine.refreshParkData()
  const w = done.weatherByHorizon
  const typical = done.typicalKept ? 'typical days kept from this month' : `${w.normal} typical days`
  const stored = `Stored ${w.forecast} forecast days, ${w.subseasonal} seasonal-outlook days and ${typical}; ${done.hours} park-days of hours; ${done.outlook} park-days of crowd outlook.`
  // How busy (D42): the crowd calendars for the month shown and the next, held for a person to keep.
  const notes = [...done.notes]
  let crowdsHeld = false
  if (tripFetchEnabled()) {
    const shown = /^\d{4}-\d{2}$/.test(month) ? month : engine.today().slice(0, 7)
    const crowds = await engine.checkCrowds({ destination: 'wdw', months: [shown, shiftMonth(shown, 1)] })
    if (crowds.ok) {
      crowdsHeld = true
      notes.push(`How busy past the outlook: ${crowds.count} park-days read, waiting for you to keep them.`)
    } else notes.push(`How busy past the outlook: no crowd calendar could be read. ${crowds.notes.join(' ')}`)
  } else notes.push('How busy: looking things up is switched off on this machine (TRIP_FETCH=off).')
  if (done.weather + done.hours + done.outlook === 0 && !crowdsHeld) back(`Nothing could be fetched. ${notes.join(' ')}`, query.toString())
  query.set('refreshed', notes.length > 0 ? `${stored} ${notes.join(' ')}` : stored)
  back(null, query.toString())
}

export async function keepDvcPullAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  const done = await tripRefusalOf(() => engine.keepDvcPull())
  backToTrip(tripId, done.message, 'saved=1#money')
}

export async function discardDvcPullAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  const tripId = String(formData.get('trip_id'))
  await engine.stashDvcPull(null)
  backToTrip(tripId, null)
}

// ---------------------------------------------------------------- the recurring list and income (PRD §14, D52)

/**
 * Run an engine call and go back to `path`: with the engine's own words when
 * it refused, else with what the call said it did (or just "saved"). The
 * redirect is outside the try, because redirect works by throwing.
 */
async function thenBack(path: string, run: (engine: Engine) => Promise<string | void>): Promise<never> {
  const { engine } = await requireEngine()
  const { EngineError } = await import('@/server/engine')
  let error: string | null = null
  let saved: string | void = undefined
  try {
    saved = await run(engine)
  } catch (e) {
    if (!(e instanceof EngineError)) throw e
    error = e.message
  }
  afterWrite()
  backWith(path, error ? { error } : { saved: saved || '1' })
}

function backWith(path: string, query: { error: string } | { saved: string }): never {
  const [base, hash] = path.split('#')
  const [key, value] = 'error' in query ? ['error', query.error] : ['saved', query.saved]
  redirect(`${base}?${key}=${encodeURIComponent(value)}${hash ? `#${hash}` : ''}`)
}

const DATE = /^\d{4}-\d{2}-\d{2}$/

function linkTargetOf(value: string): { kind: 'account' | 'debt' | 'income'; id: string } | null {
  const [kind, id] = value.split(':')
  if ((kind === 'account' || kind === 'debt' || kind === 'income') && id) return { kind, id }
  return null
}

function namesFrom(text: string): string[] {
  return text.split(/[\n,]/).map((n) => n.trim()).filter(Boolean)
}

export async function pasteSimplifiAction(formData: FormData): Promise<void> {
  const text = String(formData.get('paste') ?? '')
  if (text.trim() === '') backWith('/recurring', { error: "Paste Simplifi's recurring list first." })
  await thenBack('/recurring', async (engine) => {
    await engine.stashSimplifiPaste(text)
  })
}

export async function discardSimplifiPasteAction(): Promise<void> {
  await thenBack('/recurring', (engine) => engine.discardSimplifiPaste())
}

export async function keepSimplifiPasteAction(formData: FormData): Promise<void> {
  const endIds = formData.getAll('end').map(String)
  const names = formData.getAll('link_name').map(String)
  const targets = formData.getAll('link_target').map(String)
  const links = names.flatMap((name, i) => {
    const target = linkTargetOf(targets[i] ?? '')
    return target ? [{ name, ...target }] : []
  })
  await thenBack('/recurring', async (engine) => {
    const done = await engine.keepSimplifiPaste({ endIds, links })
    return `Kept: ${done.added} new, ${done.changed} changed, ${done.ended} removed.`
  })
}

/** "Known in Simplifi as" on an account (Settings), a debt or an income source: one name per line or comma. */
export async function setSimplifiNamesAction(formData: FormData): Promise<void> {
  const target = linkTargetOf(String(formData.get('target') ?? ''))
  const back = String(formData.get('back') ?? '/recurring')
  const names = namesFrom(String(formData.get('names') ?? ''))
  // Only a path on this site: "//elsewhere" would leave it.
  await thenBack(/^\/(?!\/)/.test(back) ? back : '/recurring', async (engine) => {
    if (target) await engine.setSimplifiNames(target.kind, target.id, names)
  })
}

/** Link one Simplifi row: its name joins the chosen account's, debt's or source's names. */
export async function linkSimplifiRowAction(formData: FormData): Promise<void> {
  const target = linkTargetOf(String(formData.get('link_target') ?? ''))
  const name = String(formData.get('link_name') ?? '')
  await thenBack('/recurring', async (engine) => {
    if (!target) return
    const current = (await engine.simplifiTargets()).find((t) => t.kind === target.kind && t.id === target.id)
    await engine.setSimplifiNames(target.kind, target.id, [...(current?.simplifiNames ?? []), name])
  })
}

/** Take one Simplifi name off whatever it is linked to. */
export async function unlinkSimplifiRowAction(formData: FormData): Promise<void> {
  const { simplifiKey } = await import('@/domain')
  const target = linkTargetOf(String(formData.get('link_target') ?? ''))
  const name = simplifiKey(String(formData.get('link_name') ?? ''))
  await thenBack('/recurring', async (engine) => {
    if (!target) return
    const current = (await engine.simplifiTargets()).find((t) => t.kind === target.kind && t.id === target.id)
    const kept = (current?.simplifiNames ?? []).filter((n) => simplifiKey(n) !== name)
    await engine.setSimplifiNames(target.kind, target.id, kept)
  })
}

async function recurringFields(formData: FormData) {
  const { parseAmountOrNull, isFrequency } = await import('@/domain')
  const frequency = String(formData.get('frequency') ?? '')
  return {
    name: String(formData.get('name') ?? ''),
    amountCents: parseAmountOrNull(String(formData.get('amount') ?? '')) ?? 0,
    frequency: isFrequency(frequency) ? frequency : ('monthly' as const),
  }
}

export async function addRecurringAction(formData: FormData): Promise<void> {
  const fields = await recurringFields(formData)
  await thenBack('/recurring', async (engine) => {
    await engine.addRecurring(fields)
  })
}

export async function updateRecurringAction(formData: FormData): Promise<void> {
  const fields = await recurringFields(formData)
  await thenBack('/recurring', (engine) => engine.updateRecurring(String(formData.get('id')), fields))
}

export async function endRecurringAction(formData: FormData): Promise<void> {
  await thenBack('/recurring', (engine) => engine.endRecurring(String(formData.get('id'))))
}

/** A form on Income: refused, it gets back what was posted and why, so nothing typed is lost. */
export interface IncomeFormState {
  error: string | null
  values: Record<string, string[]>
  attempt: number
}

function postedValues(formData: FormData): Record<string, string[]> {
  const values: Record<string, string[]> = {}
  for (const [key, value] of formData.entries()) {
    if (key.startsWith('$') || typeof value !== 'string') continue
    ;(values[key] ??= []).push(value)
  }
  return values
}

/** Run an engine call for a form on Income: back to the form with the reason if refused, else on to `back`. */
async function onIncomeForm(
  previous: IncomeFormState,
  formData: FormData,
  back: string,
  run: (engine: Engine) => Promise<string | null>,
): Promise<IncomeFormState> {
  const { engine } = await requireEngine()
  const { EngineError } = await import('@/server/engine')
  let error: string | null
  try {
    error = await run(engine)
  } catch (e) {
    if (!(e instanceof EngineError)) throw e
    error = e.message
  }
  if (error) return { error, values: postedValues(formData), attempt: previous.attempt + 1 }
  afterWrite()
  backWith(back, { saved: '1' })
}

/**
 * Paystub lines typed as dollars ("830.54") or a percent of the check ("6%").
 * A line without an amount is dropped, whatever its label: not every line on
 * a form applies to every stub.
 */
async function paystubLines(formData: FormData, prefix: 'pretax' | 'tax') {
  const { parseAmountOrNull, parsePercentOrNull } = await import('@/domain')
  const labels = formData.getAll(`${prefix}_label`).map(String)
  const amounts = formData.getAll(`${prefix}_amount`).map(String)
  const lines: { label: string; cents?: number | null; percentBasisPoints?: number | null }[] = []
  const problems: string[] = []
  labels.forEach((label, i) => {
    const raw = (amounts[i] ?? '').trim()
    if (!raw) return
    const name = label.trim() || 'Other'
    if (raw.endsWith('%')) {
      const bp = parsePercentOrNull(raw)
      if (bp === null) problems.push(`"${raw}" is not a percent.`)
      else lines.push({ label: name, percentBasisPoints: bp })
    } else {
      const cents = parseAmountOrNull(raw)
      if (cents === null) problems.push(`"${name}": "${raw}" is not an amount. Use dollars, like 830.54, or a percent, like 6%.`)
      else lines.push({ label: name, cents })
    }
  })
  return { lines, problems }
}

export async function saveIncomeSourceAction(previous: IncomeFormState, formData: FormData): Promise<IncomeFormState> {
  const { parseAmountOrNull, parsePercentOrNull, isFrequency } = await import('@/domain')
  const id = String(formData.get('id') ?? '') || undefined
  const pretax = await paystubLines(formData, 'pretax')
  const taxes = await paystubLines(formData, 'tax')
  const startedOn = String(formData.get('started_on') ?? '').trim()
  const shareText = String(formData.get('spending_share') ?? '').trim()
  const share = shareText === '' ? 2000 : parsePercentOrNull(shareText)
  const money = (field: string) => parseAmountOrNull(String(formData.get(field) ?? ''))
  const frequency = String(formData.get('frequency') ?? '')
  const names = namesFrom(String(formData.get('simplifi_names') ?? ''))
  // One of us ("user:<id>"), or someone else, named in the box beside it.
  const whose = String(formData.get('whose') ?? '')
  return onIncomeForm(previous, formData, id ? `/income#source-${id}` : '/income', async (engine) => {
    const problem =
      [...pretax.problems, ...taxes.problems][0] ??
      (startedOn && !DATE.test(startedOn) ? 'Give the start date as a date.' : null) ??
      (share === null ? 'The spending share is a percent, like 20.' : null)
    if (problem) return problem
    const saved = await engine.saveIncomeSource(
      {
        personUserId: whose.startsWith('user:') ? whose.slice('user:'.length) : null,
        person: String(formData.get('person') ?? ''),
        name: String(formData.get('name') ?? ''),
        frequency: isFrequency(frequency) ? frequency : 'biweekly',
        startedOn: startedOn || null,
        annualSalaryCents: money('annual_salary'),
        grossPerCheckCents: money('gross_per_check'),
        pretax: pretax.lines,
        taxes: taxes.lines,
        netPerCheckCents: money('net_per_check'),
        spendingShareBasisPoints: share ?? 2000,
      },
      id,
    )
    if (id || names.length > 0) await engine.setSimplifiNames('income', saved, names)
    return null
  })
}

export async function endIncomeSourceAction(formData: FormData): Promise<void> {
  await thenBack('/income', (engine) => engine.endIncomeSource(String(formData.get('id'))))
}

export async function addIncomePaymentAction(previous: IncomeFormState, formData: FormData): Promise<IncomeFormState> {
  const { parseAmountOrNull } = await import('@/domain')
  const sourceId = String(formData.get('income_source_id'))
  const paidOn = String(formData.get('paid_on') ?? '').trim()
  const landedText = String(formData.get('landed') ?? '')
  const landed = parseAmountOrNull(landedText)
  return onIncomeForm(previous, formData, `/income#source-${sourceId}`, async (engine) => {
    if (!DATE.test(paidOn)) return 'Give the day it landed.'
    if (landed === null) return `"${landedText}" is not an amount.`
    await engine.addIncomePayment({
      incomeSourceId: sourceId,
      paidOn,
      landedCents: landed,
      pretaxEstimateCents: parseAmountOrNull(String(formData.get('pretax_estimate') ?? '')),
      note: String(formData.get('note') ?? ''),
    })
    return null
  })
}

export async function removeIncomePaymentAction(formData: FormData): Promise<void> {
  await thenBack(`/income#source-${String(formData.get('income_source_id'))}`, (engine) =>
    engine.removeIncomePayment(String(formData.get('id'))),
  )
}

// ---------------------------------------------------------------- "Check for updates"

/**
 * The footer's "Check for updates": ask the registry now instead of waiting
 * for the hourly check, then draw every page again so the footer says what
 * it found. It reads a public registry and writes nothing, so either spouse
 * may press it.
 */
export async function checkForUpdatesAction(): Promise<void> {
  await requireEngine()
  await checkForUpdatesNow()
  revalidatePath('/', 'layout')
}

// ---------------------------------------------------------------- "Update now"

export interface UpdateNowResult {
  started: boolean
  /** Watchtower finished and answered while this build was still running, so it most likely changed nothing. */
  answered: boolean
  message: string
}

/**
 * Ask Watchtower to update Ballast. The attempt is recorded before the request
 * goes out, because a successful update stops this container -- often before
 * this action can answer, which the page reads as started.
 */
export async function updateNowAction(): Promise<UpdateNowResult> {
  const { engine } = await requireEngine()
  const config = selfUpdateConfig()
  if (!selfUpdateOffered() || !config.url) {
    return { started: false, answered: false, message: 'Updates through Watchtower are not set up.' }
  }
  const token = watchtowerToken()
  const attemptId = await engine.recordUpdateAttempt({
    url: updateUrl(config.url, config.image),
    tokenSent: token !== null,
    revisionBefore: runningBuild().revision,
  })
  const call = await callWatchtower({ url: config.url, token, image: config.image })
  const failed = call.outcome === 'rejected' || call.outcome === 'unreachable'
  await engine.finishUpdateAttempt(attemptId, {
    outcome: call.outcome,
    httpStatus: call.httpStatus,
    responseBody: call.body,
    error: call.reason,
    elapsedMs: call.elapsedMs,
    verdict: failed ? 'failed' : undefined,
  })
  // Started: this container is stopping, or about to. Drawing the page again
  // would only hold up the stop, and the new build draws it afresh anyway.
  if (call.outcome === 'dropped') return { started: true, answered: false, message: 'Updating' }
  afterWrite()
  if (call.outcome === 'rejected') {
    const hint = call.httpStatus === 401 || call.httpStatus === 403 ? ' — check WATCHTOWER_TOKEN' : ''
    return { started: false, answered: true, message: `Watchtower turned it down (HTTP ${call.httpStatus})${hint}. Nothing was updated.` }
  }
  if (call.outcome === 'unreachable') {
    return { started: false, answered: false, message: `Could not reach Watchtower at ${config.url}: ${call.reason}. Nothing was updated.` }
  }
  return { started: true, answered: true, message: 'Updating' }
}

export interface UpdateConnectionTest {
  ok: boolean
  watchtower: string
  backups: string
}

/** Is Watchtower there, and can a backup be written? Never starts an update. */
export async function testUpdateConnectionAction(): Promise<UpdateConnectionTest> {
  await requireEngine()
  const config = selfUpdateConfig()
  const dir = process.env.BALLAST_BACKUP_DIR?.trim() || DEFAULT_BACKUP_DIR
  const [wt, folder] = await Promise.all([
    config.url ? testWatchtower({ url: config.url }) : Promise.resolve(null),
    checkBackupFolder(dir),
  ])
  const watchtower = !config.url
    ? 'Watchtower is not set up: set WATCHTOWER_URL and WATCHTOWER_TOKEN.'
    : wt?.reachable
      ? `Watchtower answers at ${config.url}${config.tokenSet ? '' : ', but no token is set'}. The token is checked for real when you press Update now: a wrong one updates nothing.`
      : `Could not reach Watchtower at ${config.url}: ${wt?.reason}. Check the address and port, and that this container can reach it.`
  const backups = folder.ok
    ? `Backups before an update go to ${dir}, and it can be written.`
    : `No backup could be taken before an update: ${folder.reason}.`
  return { ok: Boolean(config.url && wt?.reachable && folder.ok), watchtower, backups }
}

export async function dismissBackupNoticeAction(formData: FormData): Promise<void> {
  const { engine } = await requireEngine()
  await engine.dismissBackupNotice(String(formData.get('backup_id')))
  afterWrite()
}
