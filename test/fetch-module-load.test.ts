import { afterEach, describe, expect, it, vi } from 'vitest'

// The entry modules of bray's subpaths whose handlers fetch, and the NIP-05 module
const MODULES = [
  '../src/admin/index.js',
  '../src/identity/index.js',
  '../src/identity/nip05.js',
  '../src/marketplace/index.js',
  '../src/relay/index.js',
  '../src/social/index.js',
  '../src/util/index.js',
  '../src/workflow/index.js',
]

/** Whether loading the module afresh loads the undici package */
async function loadsUndici(path: string): Promise<boolean> {
  vi.resetModules()
  let loaded = false
  vi.doMock('undici', async (importOriginal) => {
    loaded = true
    return importOriginal()
  })
  await import(path)
  return loaded
}

afterEach(() => {
  vi.doUnmock('undici')
})

describe('the modules of the handlers that fetch', () => {
  it.each(MODULES)('load without the undici package: %s', async (path) => {
    expect(await loadsUndici(path)).toBe(false)
  })

  it('are told apart from a module that loads it, as the HTTP client does to set the Tor proxy', async () => {
    expect(await loadsUndici('../src/http-client.js')).toBe(true)
  })
})
