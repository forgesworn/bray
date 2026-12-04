import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { READ_BACK_PROBES, mayWriteUnreadableHosts, probeReadsBack } from '../src/url-readback.js'
import { stubUnreadableHost } from './helpers/unreadable-url.js'

const all = () => true
const none = () => false
/** A read-back check that fails the probe URL given and no other */
const failing = (probe: string) => (input: string) => input !== probe

/** Whether this platform's URL parser reads the URL back as it writes it: one it does not parse counts as one it cannot */
function readsBackHere(input: string): boolean {
  try {
    const url = new URL(input)
    return new URL(url.href).hostname === url.hostname
  } catch {
    return false
  }
}

/** What a call gives, or the message of what it throws */
function attempt<T>(call: () => T): T | string {
  try {
    return call()
  } catch (error) {
    return `threw ${(error as Error).message}`
  }
}

/** The platform's decision, from the module loaded afresh, so not yet made */
async function freshDecision(): Promise<() => boolean> {
  vi.resetModules()
  return (await import('../src/url-readback.js')).hostsMayNotReadBack
}

/** Runs the decision with the process's version list replaced as given, and puts the list back after */
function withVersions(replacement: PropertyDescriptor, decide: () => boolean): boolean {
  const own = Object.getOwnPropertyDescriptor(process, 'versions')!
  Object.defineProperty(process, 'versions', { configurable: true, enumerable: true, ...replacement })
  try {
    return decide()
  } finally {
    Object.defineProperty(process, 'versions', own)
  }
}
const versionsOf = (value: unknown) => ({ value, writable: false })

/** Runs the decision with the global process replaced as given, or taken away, and puts it back after */
function withProcess(replacement: PropertyDescriptor | undefined, decide: () => boolean): boolean {
  const own = Object.getOwnPropertyDescriptor(globalThis, 'process')!
  if (replacement === undefined) delete (globalThis as { process?: unknown }).process
  else Object.defineProperty(globalThis, 'process', { configurable: true, ...replacement })
  try {
    return decide()
  } finally {
    Object.defineProperty(globalThis, 'process', own)
  }
}

/** Puts a URL class in front of the global one that refuses every probe URL */
function refuseEveryProbe(): void {
  const Behind = globalThis.URL
  vi.stubGlobal('URL', class extends Behind {
    constructor(input: string | URL, base?: string | URL) {
      if (READ_BACK_PROBES.includes(String(input))) throw new TypeError('refused')
      super(input, base)
    }
  })
}

/** Puts a URL class in front of the global one that refuses any URL holding a character outside ASCII together with xn-- */
function refuseThePlainerProbes(): void {
  const Behind = globalThis.URL
  vi.stubGlobal('URL', class extends Behind {
    constructor(input: string | URL, base?: string | URL) {
      if (/[^\x00-\x7f]/.test(String(input)) && /xn--/i.test(String(input))) throw new TypeError('refused')
      super(input, base)
    }
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('whether the platform\'s URL parser may write a host it cannot read back', () => {
  it.each([undefined, null, {}, { node: 1 }, { node: '1.0.0' }, { bun: '1.0.0' }, { node: '1.0.0', ada: undefined }])(
    'is decided by the probe URLs where the version list names no parser version: %j',
    (versions) => {
      expect(mayWriteUnreadableHosts(versions, all)).toBe(false)
      expect(mayWriteUnreadableHosts(versions, none)).toBe(true)
      for (const probe of READ_BACK_PROBES) expect(mayWriteUnreadableHosts(versions, failing(probe))).toBe(true)
    },
  )

  it.each(['3.0.0', '3.2.1', '3.4.2', '3.10.2-rc'])('is so for a parser version from the line whose releases fail the probe URLs (case %#), whatever the probe URLs give', (parser) => {
    expect(mayWriteUnreadableHosts({ node: '1.0.0', ada: parser }, all)).toBe(true)
    expect(mayWriteUnreadableHosts({ ada: parser }, all)).toBe(true)
  })

  it.each([null, '', 'x', '4', '4.0', 4])('is so where the URL parser\'s version is %j, whatever the probe URLs give', (parser) => {
    expect(mayWriteUnreadableHosts({ node: '1.0.0', ada: parser }, all)).toBe(true)
  })

  it.each(['2.9.2', '4.0.0', '5.1.0'])('is decided by the probe URLs for a parser version outside that line (case %#)', (parser) => {
    for (const versions of [{ node: '1.0.0', ada: parser }, { ada: parser }]) {
      expect(mayWriteUnreadableHosts(versions, all)).toBe(false)
      expect(mayWriteUnreadableHosts(versions, none)).toBe(true)
      for (const probe of READ_BACK_PROBES) expect(mayWriteUnreadableHosts(versions, failing(probe))).toBe(true)
    }
  })

  it('is so where the version list cannot be read', () => {
    const versions = { get ada(): string { throw new Error('not here') } }

    expect(attempt(() => mayWriteUnreadableHosts(versions, all))).toBe(true)
  })

  it('is so where a probe URL cannot be asked', () => {
    expect(attempt(() => mayWriteUnreadableHosts({ node: '1.0.0', ada: '4.0.0' }, () => { throw new Error('no parser') }))).toBe(true)
  })

  it('asks every probe URL, among them one written with percent escapes and one in full-width letters', () => {
    const asked: string[] = []
    mayWriteUnreadableHosts({ node: '1.0.0', ada: '4.0.0' }, (input) => {
      asked.push(input)
      return true
    })

    expect(asked).toEqual([...READ_BACK_PROBES])
    expect(asked).toContain('https://%C3%BCxn--.example/')
    expect(asked).toContain('https://üｘｎ－－.example/')
  })

  it('keeps its probe URLs: the exported list cannot be emptied, and the decision still asks every one', () => {
    const given = [...READ_BACK_PROBES]
    try {
      expect(Object.isFrozen(READ_BACK_PROBES)).toBe(true)
      expect(attempt(() => { (READ_BACK_PROBES as string[]).length = 0 })).toMatch(/^threw /)
      expect(attempt(() => (READ_BACK_PROBES as string[]).splice(0))).toMatch(/^threw /)
      expect([...READ_BACK_PROBES]).toEqual(given)
      expect(given).toHaveLength(7)
      for (const probe of given) expect(mayWriteUnreadableHosts({ node: '1.0.0', ada: '4.0.0' }, failing(probe))).toBe(true)
    } finally {
      // Puts back a list that could be emptied, so the tests after this one see it as it was
      if (!Object.isFrozen(READ_BACK_PROBES)) (READ_BACK_PROBES as string[]).splice(0, READ_BACK_PROBES.length, ...given)
    }
  })

  it('counts a probe URL the parser does not parse as one it cannot read back', () => {
    expect(probeReadsBack('https://[unclosed/')).toBe(false)
  })

  it('writes the escaped and the full-width probe URLs with the host of the plain one', () => {
    const host = new URL('https://üxn--.example/').hostname

    expect(new URL('https://%C3%BCxn--.example/').hostname).toBe(host)
    expect(new URL('https://üｘｎ－－.example/').hostname).toBe(host)
  })
})

describe('the decision for a platform whose URL parser cannot read back the host it writes for the probe URLs', () => {
  beforeEach(() => {
    stubUnreadableHost()
  })

  const versions = process.versions
  const tamperings: Array<[string, (decide: () => boolean) => boolean]> = [
    ['as it is', decide => decide()],
    ['with a version list that names nothing', decide => withVersions(versionsOf({}), decide)],
    ['with a version list that has no node entry', decide => withVersions(versionsOf({ ...versions, node: undefined }), decide)],
    ['with a node entry that is a number', decide => withVersions(versionsOf({ ...versions, node: 1 }), decide)],
    ['with a parser version said to be 4.0.0', decide => withVersions(versionsOf({ ...versions, ada: '4.0.0' }), decide)],
    ['with a version list that cannot be read', decide => withVersions({ get() { throw new Error('no versions') } }, decide)],
    ['with a stand-in process that names nothing', decide => withProcess({ value: { env: {}, versions: {} }, writable: true }, decide)],
    ['with no process', decide => withProcess(undefined, decide)],
    ['behind a URL class that refuses the plainer probe URLs, with a parser version said to be 4.0.0', (decide) => {
      refuseThePlainerProbes()
      return withVersions(versionsOf({ ...versions, ada: '4.0.0' }), decide)
    }],
    ['behind a URL class that refuses every probe URL, with a parser version said to be 4.0.0', (decide) => {
      refuseEveryProbe()
      return withVersions(versionsOf({ ...versions, ada: '4.0.0' }), decide)
    }],
  ]

  it.each(tamperings)('is that it may, decided %s', async (_name, tamper) => {
    const decide = await freshDecision()

    expect(attempt(() => tamper(decide))).toBe(true)
  })

  it('stays that it may when first made while the version list named nothing, after the list is back', async () => {
    const decide = await freshDecision()

    const first = withVersions(versionsOf({}), decide)

    expect([first, decide()]).toEqual([true, true])
  })
})

// The probe URLs and the decision, on the platform running these tests
describe('on this platform', () => {
  const answer = READ_BACK_PROBES.some(probe => !readsBackHere(probe))

  it('gives each probe URL the same answer, the one its decision rests on', async () => {
    const decide = await freshDecision()

    expect(new Set(READ_BACK_PROBES.map(readsBackHere)).size).toBe(1)
    expect(decide()).toBe(answer)
  })

  it.each([
    ['with a version list that names nothing', (decide: () => boolean) => withVersions(versionsOf({}), decide)],
    ['with a version list that has no node entry', (decide: () => boolean) => withVersions(versionsOf({ ...process.versions, node: undefined }), decide)],
    ['with no process', (decide: () => boolean) => withProcess(undefined, decide)],
  ])('gives the probe URLs\' answer, decided %s', async (_name, tamper) => {
    const decide = await freshDecision()

    expect(attempt(() => tamper(decide))).toBe(answer)
  })
})
