// Builds Dream Design's image engine (photo-engine/, PhotoCraft's engine behind wasm-bindgen) into
// public/photo-engine/, where src/lib/photoEngine.ts loads it. Needs Rust with the
// wasm32-unknown-unknown target and wasm-bindgen-cli at the version in photo-engine/Cargo.lock:
//   rustup target add wasm32-unknown-unknown
//   cargo install wasm-bindgen-cli --version <locked> --locked
// The app runs without it; only image editing waits for this build.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const crate = join(root, 'photo-engine')
const out = join(root, 'public', 'photo-engine')
const target = 'wasm32-unknown-unknown'

const lock = readFileSync(join(crate, 'Cargo.lock'), 'utf8')
const locked = /name = "wasm-bindgen"\nversion = "([^"]+)"/.exec(lock)?.[1]
let installed = ''
try {
  installed = execFileSync('wasm-bindgen', ['--version'], { encoding: 'utf8' }).trim().split(' ')[1] ?? ''
} catch {
  // reported below
}
if (!locked || installed !== locked) {
  console.error(
    `wasm-bindgen-cli ${locked ?? '?'} is needed (found ${installed || 'none'}):\n` +
      `  cargo install wasm-bindgen-cli --version ${locked} --locked`,
  )
  process.exit(1)
}

const run = (cmd, args) => execFileSync(cmd, args, { cwd: crate, stdio: 'inherit' })
run('cargo', ['build', '--release', '--lib', '--target', target])
run('wasm-bindgen', [
  '--target',
  'web',
  '--out-dir',
  out,
  '--out-name',
  'dream_photo_engine',
  join(crate, 'target', target, 'release', 'dream_photo_engine.wasm'),
])
console.log(`photo engine written to ${out}`)
