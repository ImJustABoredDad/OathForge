/**
 * The client's minimap index, textures\Minimap\md5translate.trs, which says which picture (named by its MD5) each
 * map tile's minimap is.
 */

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** The trs name of a tile's minimap picture: "<map>\mapXX_YY.blp", x first. */
export function minimapKey(directory: string, x: number, y: number): string {
  return `${directory}\\map${pad2(x)}_${pad2(y)}.blp`
}

/**
 * textures\Minimap\md5translate.trs: blocks of "dir: <map>" followed by "<map>\mapXX_YY.blp<tab><file>.blp" lines.
 * Kept in its order; lines it doesn't understand stay as they are.
 */
export function parseTrs(text: string): {
  set(dir: string, key: string, value: string): string | undefined
  values(): Set<string>
  text(): string
} {
  type Line = { key: string; value: string } | { raw: string }
  const blocks: { dir: string; lines: Line[] }[] = [{ dir: '', lines: [] }]
  for (const raw of text.split(/\r?\n/)) {
    if (!raw) continue
    const dir = /^dir:\s*(.*)$/i.exec(raw)
    if (dir) {
      blocks.push({ dir: dir[1]!.trim(), lines: [] })
      continue
    }
    const tab = raw.indexOf('\t')
    blocks[blocks.length - 1]!.lines.push(tab > 0 ? { key: raw.slice(0, tab), value: raw.slice(tab + 1) } : { raw })
  }
  return {
    set(dir, key, value) {
      let block = blocks.find((b) => b.dir.toLowerCase() === dir.toLowerCase())
      if (!block) blocks.push((block = { dir, lines: [] }))
      const line = block.lines.find(
        (l): l is { key: string; value: string } => 'key' in l && l.key.toLowerCase() === key.toLowerCase()
      )
      if (!line) {
        block.lines.push({ key, value })
        return undefined
      }
      const old = line.value
      line.value = value
      return old
    },
    values() {
      const out = new Set<string>()
      for (const b of blocks) for (const l of b.lines) if ('value' in l) out.add(l.value.toLowerCase())
      return out
    },
    text() {
      const out: string[] = []
      for (const b of blocks) {
        if (b.dir) out.push(`dir: ${b.dir}`)
        for (const l of b.lines) out.push('raw' in l ? l.raw : `${l.key}\t${l.value}`)
      }
      return out.join('\r\n') + '\r\n'
    }
  }
}
