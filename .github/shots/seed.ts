// Throwaway (claude/find-wide-shots only): a household with priced resorts and a session cookie for screenshots.
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { writeFileSync } from 'node:fs'
import { encode } from 'next-auth/jwt'
import * as schema from '../../src/db/schema'
import { Engine } from '../../src/server/engine'

async function main() {
  const client = postgres(process.env.DATABASE_URL!, { max: 2, prepare: false })
  const db = drizzle(client, { schema })
  const [household] = await db.insert(schema.households).values({ name: 'Shots household' }).returning()
  const [user] = await db.insert(schema.users).values({ issuer: 'https://accounts.google.com', subject: 'shots', email: 'shots@example.com', displayName: 'Shots' }).returning()
  await db.insert(schema.householdMembers).values({ userId: user!.id, householdId: household!.id })
  const engine = new Engine({ householdId: household!.id, actorUserId: user!.id, db })
  await engine.setUsualParty([
    { name: 'Adult one', band: 'adult', parkHopper: false },
    { name: 'Adult two', band: 'adult', parkHopper: false },
    { name: 'Child', band: 'child', parkHopper: false },
  ])
  const today = engine.today()
  const stays: [string, number][] = [['Pop Century Resort', 190_00], ['Art of Animation Resort', 290_00]]
  const rates = []
  for (let w = 0; w < 56; w += 1) {
    const d = new Date(`${today}T12:00:00Z`)
    d.setUTCDate(d.getUTCDate() + w * 7)
    const start = d.toISOString().slice(0, 10)
    for (const [stay, base] of stays) {
      const swing = Math.round(base * (0.25 * Math.sin(w / 3) + 0.1 * Math.cos(w * 1.7)))
      rates.push({ source: 'resortings', stay, period: 'week' as const, periodStart: start, nightlyCents: base + swing, observedOn: today, fetchedOn: today, sourceUrl: 'https://resortings.com/' })
    }
  }
  await engine.recordLodgingRates(rates)
  const token = await encode({
    token: { sub: user!.id, name: 'Shots', email: 'shots@example.com', userId: user!.id, householdId: household!.id },
    secret: process.env.AUTH_SECRET!,
    salt: 'authjs.session-token',
  })
  writeFileSync('.github/shots/cookie.txt', token)
  await client.end()
  console.log('seeded', household!.id)
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
