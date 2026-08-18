// Runs the trading server + Vite dev server together.
//   npm run dev:all
import { spawn } from 'node:child_process'

const procs = [
  { name: 'server', cmd: process.execPath, args: ['server/index.js'] },
  { name: 'vite', cmd: process.execPath, args: ['node_modules/vite/bin/vite.js'] },
]

for (const p of procs) {
  const child = spawn(p.cmd, p.args, { stdio: 'inherit', cwd: process.cwd() })
  child.on('exit', (code) => {
    console.log(`[dev] ${p.name} exited (${code})`)
    for (const o of procs) if (o.child && o.child !== child) o.child.kill()
    process.exit(0)
  })
  p.child = child
}

process.on('SIGINT', () => {
  for (const p of procs) p.child && p.child.kill('SIGINT')
  process.exit(0)
})
