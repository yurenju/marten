import { parseInline, type InlineNode } from '../document/inline'
import { scanBlocks } from '../document/parse'

/**
 * Drive itself puts no constraints on `path` at all — it is an unconstrained string in
 * the schema. Every rule below comes from downstream: the Library syncs to a macOS
 * filesystem and is opened by desktop Obsidian, so Obsidian's forbidden set is the
 * binding one (docs/drive-api.md).
 */
const FORBIDDEN = /[*"\\/<>:|?\u0000-\u001f\u007f]/g

/** Long enough for a descriptive Chinese title, short enough to survive any filesystem. */
const MAX_NAME = 120

export function sanitizeFileName(name: string): string {
  return name
    .normalize('NFC')
    .replace(FORBIDDEN, '')
    // Leading dots would hide the Note from marten and from Obsidian alike.
    .replace(/^\.+/, '')
    // Trailing dots and spaces are legal here and broken on the other side of the sync.
    .replace(/[.\s]+$/, '')
    .trim()
    .slice(0, MAX_NAME)
}

/** Length cap for a name derived from content — a title, not a first paragraph. */
const MAX_DERIVED = 60

/**
 * The default name for a new Note, taken from its first line (ADR-0002).
 *
 * Path is the only search mechanism in v1, so `untitled-3.md` is indistinguishable from
 * a Note that does not exist. This is load-bearing, not a nicety.
 *
 * Returns null when there is nothing to derive from; the caller falls back to something
 * still more informative than `untitled` — a timestamp.
 */
export function deriveFileName(source: string): string | null {
  for (const block of scanBlocks(source)) {
    if (block.kind === 'frontmatter' || block.kind === 'blank') continue

    const text = source.slice(block.start, block.end)
    const firstLine = text.split('\n').find((line) => line.trim() !== '')
    if (firstLine === undefined) continue

    const stripped = plainText(parseInline(firstLine.replace(/^\s{0,3}#{1,6}\s+/, '').trim()))
    const name = sanitizeFileName(stripped).slice(0, MAX_DERIVED).trim()
    if (name !== '') return name
  }
  return null
}

/** The visible text of an inline run — markup dropped, wikilink labels preferred. */
function plainText(nodes: readonly InlineNode[]): string {
  let out = ''
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
        out += node.text
        break
      case 'escape':
        out += node.char
        break
      case 'break':
        out += ' '
        break
      case 'code':
        out += node.text
        break
      case 'wikilink':
        out += node.label !== '' ? node.label : node.target
        break
      default:
        out += plainText(node.children)
    }
  }
  return out
}

/** `筆記/新的.md` → `筆記/新的 2.md` when the name is taken. */
export function uniquePath(path: string, taken: ReadonlySet<string>): string {
  if (!taken.has(path)) return path

  const dot = path.lastIndexOf('.')
  const cut = dot > path.lastIndexOf('/') ? dot : path.length
  const stem = path.slice(0, cut)
  const extension = path.slice(cut)

  for (let n = 2; ; n++) {
    const candidate = `${stem} ${n}${extension}`
    if (!taken.has(candidate)) return candidate
  }
}

/** The name a new Note gets before it has any content worth deriving from. */
export function timestampFileName(now: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}${pad(now.getMinutes())}`
}
