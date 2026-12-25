// Vitest loads itself twice when the working directory has a lower-case drive
// letter, as in VS Code terminals, so start it with a normalised one.
import { spawnSync } from 'node:child_process'
import path from 'node:path'

const cwd = process.cwd().replace(/^[a-z]:/, (d) => d.toUpperCase())
const { status } = spawnSync(process.execPath, [path.join(cwd, 'node_modules/vitest/vitest.mjs'), 'run', ...process.argv.slice(2)], { cwd, stdio: 'inherit' })
process.exit(status ?? 1)
