import { createRequire } from 'node:module'
import { Worker } from 'node:worker_threads'

const require = createRequire(import.meta.url)

// Parsing untrusted compressed PDFs runs outside the worker's event loop with
// a memory limit and deadline. Inspect parsed names, including #xx escapes and
// compressed object streams; searching the original bytes cannot do that.
const scanner = `
const { parentPort, workerData } = require('node:worker_threads');
const { dirname, join } = require('node:path');
const { PDFDocument, PDFDict, PDFArray, PDFName, PDFStream } = require(workerData.library);
// Worker heap limits do not cover typed-array backing stores. Bound the
// parser's decompression allocations too. This adapter targets pinned
// pdf-lib 1.17.1 and is exercised by the compressed-bomb regression test.
const DecodeStream = require(join(dirname(workerData.library), 'core/streams/DecodeStream.js')).default;
const ensureBuffer = DecodeStream.prototype.ensureBuffer;
let decodedAllocations = 0;
DecodeStream.prototype.ensureBuffer = function(requested) {
  const maximum = 32 * 1024 * 1024;
  if (!Number.isSafeInteger(requested) || requested < 0 || requested > maximum || this.minBufferLength > maximum)
    throw new Error('complex');
  if (requested > this.buffer.byteLength) {
    let size = this.minBufferLength;
    while (size < requested) size *= 2;
    decodedAllocations += size;
    if (decodedAllocations > 96 * 1024 * 1024) throw new Error('complex');
  }
  return ensureBuffer.call(this, requested);
};
const forbidden = new Set([
  'JavaScript', 'JS', 'Launch', 'EmbeddedFile', 'EmbeddedFiles', 'RichMedia',
  'SubmitForm', 'ImportData', 'GoToR', 'GoToE', 'OpenAction', 'AA', 'AcroForm',
  'XFA', 'Sound', 'Movie', 'Rendition', 'Screen', 'FileAttachment', 'URI'
]);
(async () => {
  const document = await PDFDocument.load(workerData.body, {
    throwOnInvalidObject: true, updateMetadata: false
  });
  if (document.getPageCount() < 1 || document.getPageCount() > 5000) throw new Error('malformed');
  const seen = new Set();
  let count = 0;
  const inspect = (object, depth = 0) => {
    if (++count > 100000 || depth > 100) throw new Error('complex');
    if (object instanceof PDFName && forbidden.has(object.decodeText())) throw new Error('active');
    if (seen.has(object)) return;
    seen.add(object);
    if (object instanceof PDFStream) inspect(object.dict, depth + 1);
    else if (object instanceof PDFDict) {
      for (const [key, value] of object.entries()) {
        inspect(key, depth + 1);
        inspect(value, depth + 1);
      }
    } else if (object instanceof PDFArray) {
      for (const value of object.asArray()) inspect(value, depth + 1);
    }
  };
  inspect(document.catalog);
  const objects = document.context.enumerateIndirectObjects();
  if (objects.length > 50000) throw new Error('complex');
  for (const [, object] of objects) inspect(object);
  // Re-serialize parsed objects so trailing payloads and old incremental
  // sections are not released with the document.
  const body = await document.save({ useObjectStreams: false, updateFieldAppearances: false });
  if (body.byteLength > workerData.maxBytes) throw new Error('complex');
  parentPort.postMessage({ body }, [body.buffer]);
})().catch(error => parentPort.postMessage({
  reason: error.message === 'active' ? 'active content' : 'malformed or unsupported pdf'
}));
`

export async function inspectPdf(
  body: Buffer,
  maxBytes: number,
): Promise<{ body: Buffer; reason?: never } | { reason: string; body?: never }> {
  const text = body.toString('latin1')
  if (!text.startsWith('%PDF-') || !text.slice(-2048).includes('%%EOF')) {
    return { reason: 'malformed pdf' }
  }
  return new Promise((resolve) => {
    const worker = new Worker(scanner, {
      eval: true,
      execArgv: [],
      workerData: { body, maxBytes, library: require.resolve('pdf-lib') },
      resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16, stackSizeMb: 2 },
      stdout: true,
      stderr: true,
    })
    let settled = false
    const finish = (result: { body: Buffer } | { reason: string }) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      void worker.terminate()
      resolve(result)
    }
    const timer = setTimeout(() => finish({ reason: 'pdf inspection timed out' }), 8000)
    worker.once('message', (result: { body?: Uint8Array; reason?: string }) => {
      if (result.body) finish({ body: Buffer.from(result.body) })
      else finish({ reason: result.reason ?? 'malformed pdf' })
    })
    worker.once('error', () => finish({ reason: 'pdf inspection failed' }))
    worker.once('exit', () => finish({ reason: 'pdf inspection failed' }))
  })
}
