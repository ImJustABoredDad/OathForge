import type { WorldDataReply, WorldDataRequest } from '@shared/world-data'

/**
 * Takes the world's files from the main process and the world process (unpacking a message takes as long as it is large) and hands them to
 * the view without copying: their buffers change owner.
 */
let port: MessagePort | null = null

/** Every buffer of a reply, each once. */
function buffersOf(value: unknown, out: Set<ArrayBuffer>): void {
  if (ArrayBuffer.isView(value)) {
    if (value.buffer instanceof ArrayBuffer) out.add(value.buffer)
  } else if (Array.isArray(value)) {
    // Lists of numbers and texts hold no buffers.
    if (typeof value[0] === 'number' || typeof value[0] === 'string') return
    for (const v of value) if (v && typeof v === 'object') buffersOf(v, out)
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) if (v && typeof v === 'object') buffersOf(v, out)
  }
}

self.onmessage = (e: MessageEvent<WorldDataRequest | MessagePort>) => {
  if (!(e.data instanceof MessagePort)) return port?.postMessage(e.data)
  port = e.data
  port.onmessage = take
}

function take({ data, ports }: MessageEvent<WorldDataReply>): void {
  if ('results' in data) {
    const results = ports[0]
    if (results) results.onmessage = take
    return
  }
  const buffers = new Set<ArrayBuffer>()
  if ('result' in data) buffersOf(data.result, buffers)
  self.postMessage(data, { transfer: [...buffers] })
}
