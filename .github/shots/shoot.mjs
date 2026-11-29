// Throwaway (claude/find-wide-shots only): /trips at 1920x1080 and 390x844.
import { chromium } from 'playwright'
import { readFileSync, mkdirSync } from 'node:fs'
const token = readFileSync('.github/shots/cookie.txt', 'utf8').trim()
mkdirSync('shots', { recursive: true })
const browser = await chromium.launch()
for (const [w, h] of [[1920, 1080], [390, 844]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: 'light' })
  await ctx.addCookies([{ name: 'authjs.session-token', value: token, domain: 'localhost', path: '/' }])
  const page = await ctx.newPage()
  await page.goto('http://localhost:3000/trips', { waitUntil: 'networkidle' })
  console.log(w, page.url(), await page.evaluate(() => document.documentElement.scrollWidth))
  await page.screenshot({ path: `shots/trips-${w}x${h}.png` })
  await page.screenshot({ path: `shots/trips-${w}x${h}-full.png`, fullPage: true })
  await ctx.close()
}
await browser.close()
