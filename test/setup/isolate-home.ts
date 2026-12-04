// Runs before each test file, ahead of its imports (vitest `setupFiles`).
//
// bray keeps its state in $XDG_CONFIG_HOME/bray (default ~/.config/bray) and
// fixes that path when src/state.ts loads, so any test that started a bunker
// or a bunker client without its own `stateDir` wrote approvals and client
// keys into the developer's real state directory, run after run. Give every
// file a throwaway home instead, and drop BRAY_CONFIG, which config.ts reads
// before anything under home. A CLI a test spawns inherits the same.
//
// The file's temporary directory is a throwaway one too, holding the home:
// os.tmpdir() answers with it for the file and for the processes it starts,
// so a directory a test makes there and leaves goes when the file ends,
// rather than staying in the platform's own temporary directory.
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterAll } from 'vitest'

// The platform's own temporary directory, as it was before any test file moved it
const platformTmp = process.env.BRAY_TEST_PLATFORM_TMPDIR ??= tmpdir()
const scratch = mkdtempSync(join(platformTmp, 'bray-test-tmp-'))
process.env.TMPDIR = scratch
process.env.TMP = scratch
process.env.TEMP = scratch

const home = mkdtempSync(join(tmpdir(), 'bray-test-home-'))
process.env.HOME = home
process.env.USERPROFILE = home
process.env.XDG_CONFIG_HOME = join(home, '.config')
delete process.env.BRAY_CONFIG

afterAll(() => rmSync(scratch, { recursive: true, force: true }))
