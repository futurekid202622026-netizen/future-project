'use client'

type NdefWriter = {
  write(
    message: {
      records: { recordType: 'text'; data: string; encoding: 'utf-8'; lang: string }[]
    },
    options: { signal: AbortSignal },
  ): Promise<void>
}

type NdefConstructor = new () => NdefWriter

function writerConstructor(): NdefConstructor | undefined {
  if (typeof window === 'undefined' || !window.isSecureContext) return undefined
  return (window as unknown as { NDEFReader?: NdefConstructor }).NDEFReader
}

/** Web NFC writes are available only in a secure browser with native NDEF support. */
export function attendanceNfcAvailable(): boolean {
  return Boolean(writerConstructor())
}

/** Call directly from the operator's click; the browser owns the permission prompt. */
export async function writeAttendanceNfc(token: string, signal: AbortSignal): Promise<void> {
  if (!/^fk-attendance:v1:[A-Za-z0-9_-]{43}$/.test(token))
    throw new TypeError('Invalid attendance card token')
  await writeNdefToken(token, signal)
}

/** Staff badges use a separate credential namespace from child cards. */
export async function writeStaffAttendanceNfc(token: string, signal: AbortSignal): Promise<void> {
  if (!/^fk-staff-attendance:v1:[A-Za-z0-9_-]{43}$/.test(token))
    throw new TypeError('Invalid staff attendance card token')
  await writeNdefToken(token, signal)
}

async function writeNdefToken(token: string, signal: AbortSignal): Promise<void> {
  const Reader = writerConstructor()
  if (!Reader) throw new DOMException('Web NFC is unavailable', 'NotSupportedError')
  signal.throwIfAborted()
  const writer = new Reader()
  await writer.write(
    { records: [{ recordType: 'text', data: token, encoding: 'utf-8', lang: 'en' }] },
    { signal },
  )
}
