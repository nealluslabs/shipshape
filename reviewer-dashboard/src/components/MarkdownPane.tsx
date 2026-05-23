import { useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

interface Props {
  file: string
}

type State = { status: 'loading' } | { status: 'ok'; content: string } | { status: 'error' }

export default function MarkdownPane({ file }: Props) {
  const [state, setState] = useState<State>({ status: 'loading' })

  useEffect(() => {
    setState({ status: 'loading' })
    fetch(`/${file}`)
      .then((r) => {
        if (!r.ok) throw new Error('not found')
        return r.text()
      })
      .then((content) => setState({ status: 'ok', content }))
      .catch(() => setState({ status: 'error' }))
  }, [file])

  if (state.status === 'loading') {
    return <div className="pane-status">Loading…</div>
  }

  if (state.status === 'error') {
    return (
      <div className="pane-status pane-error">
        <strong>Document not found</strong>
        <p>{file} could not be loaded. Make sure this file exists in the docs/ folder on the current branch.</p>
      </div>
    )
  }

  return (
    <article className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {state.content}
      </ReactMarkdown>
    </article>
  )
}
