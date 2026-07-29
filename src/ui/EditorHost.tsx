import { memo, useEffect, useRef } from 'react'
import { Editor } from '../editor/editor'

/**
 * The React/editor boundary (ADR-0008).
 *
 * This component mounts a container and then never renders again — the comparator is a
 * constant `true` and the effect's dependency array is permanently empty. Everything
 * inside the container is the browser's DOM and the editor's imperative code; React does
 * not reconcile a single node of it.
 *
 * That is not an optimisation. contenteditable is mutated by the browser as the user
 * types, and a reconciliation pass landing during IME composition replaces the node being
 * composed into — which on iOS Safari means the composition is abandoned with no
 * `compositionend` and the half-formed Zhuyin is committed as text (ADR-0005). The React
 * wrappers around ProseMirror and Lexical exist for exactly this reason.
 *
 * **Do not make the editor's contents a controlled value.** Any refactor that pulls the
 * document into React state reintroduces the failure this boundary prevents.
 */
export const EditorHost = memo(
  function EditorHost({ onReady }: { onReady: (editor: Editor) => void }) {
    const container = useRef<HTMLDivElement>(null)
    const ready = useRef(onReady)
    ready.current = onReady

    useEffect(() => {
      const element = container.current
      if (!element) return

      const editor = new Editor(element)
      ready.current(editor)
      return () => editor.destroy()
      // Empty on purpose: mounting twice would throw away the user's DOM.
    }, [])

    return <div className="editor-host" ref={container} />
  },
  () => true,
)
