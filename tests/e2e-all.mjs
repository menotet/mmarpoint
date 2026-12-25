// Runs the E2E tests in groups that do not depend on each other, each in its own app window.
// Usage: npm run e2e:all [-- --shots=folder]
import { spawn } from 'node:child_process'

const GROUPS = [
  '^(every palette|text and images|design)',
  '^(settings|live sync|presenter|own themes|overflow|several|diagrams|responsive)',
]
GROUPS.unshift(`^(?!${GROUPS.map((g) => g.slice(2, -1)).join('|')})`) // the rest
const results = await Promise.all(GROUPS.map((only) => new Promise((done) => {
  const run = spawn(process.execPath, ['tests/e2e.mjs', `--only=${only}`, ...process.argv.slice(2)])
  let out = ''
  run.stdout.on('data', (d) => (out += d))
  run.stderr.on('data', (d) => (out += d))
  run.on('close', (code) => { console.log(`== ${only}\n${out}`); done({ code, tests: (out.match(/^(ok|FAIL) /gm) ?? []).length }) })
})))
console.log(`${results.reduce((n, r) => n + r.tests, 0)} tests, ${results.filter((r) => r.code).length} groups failed`)
process.exit(results.some((r) => r.code || !r.tests) ? 1 : 0)
