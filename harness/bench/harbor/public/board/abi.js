// Calls the Blood module: a JSON request in, a JSON reply out. Node and the
// browser both load this file, so there is one copy of the memory handling.
const encoder = new TextEncoder()
const decoder = new TextDecoder()

export function bind({ exports }) {
  exports.__wasm_call_ctors?.()
  const alloc = (n) => {
    const at = exports.blood_alloc(n, 16) >>> 0
    if (!at) throw new Error('board: out of memory')
    return at
  }
  return (request) => {
    const input = encoder.encode(JSON.stringify(request))
    const at = alloc(input.length)
    new Uint8Array(exports.memory.buffer, at, input.length).set(input)
    try {
      // The module returns the length it needs and writes only what fits.
      for (let size = 1 << 18; ; ) {
        const out = alloc(size)
        const length = exports.board_call(at, input.length, out, size) >>> 0
        const text = length <= size ? decoder.decode(new Uint8Array(exports.memory.buffer, out, length)) : null
        exports.blood_free(out, size)
        if (text === null) {
          size = length
          continue
        }
        const reply = JSON.parse(text)
        if (reply.error) throw new Error(`board: ${reply.error}`)
        return reply
      }
    } finally {
      exports.blood_free(at, input.length)
    }
  }
}
