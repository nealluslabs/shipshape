import { useState, useEffect } from 'react'
import Sidebar from './components/Sidebar'
import MarkdownPane from './components/MarkdownPane'
import { nav, defaultFile } from './nav'

function getDocFromSearch(): string | null {
  const params = new URLSearchParams(window.location.search)
  return params.get('doc')
}

function setDocInSearch(file: string) {
  const params = new URLSearchParams(window.location.search)
  params.set('doc', file.replace('.md', ''))
  window.history.replaceState(null, '', `?${params.toString()}`)
}

function resolveInitialFile(): string {
  const doc = getDocFromSearch()
  if (!doc) return defaultFile
  const match = nav
    .flatMap((g) => g.items)
    .find((item) => item.file === `${doc}.md` || item.file === doc)
  return match ? match.file : defaultFile
}

export default function App() {
  const [activeFile, setActiveFile] = useState(resolveInitialFile)

  useEffect(() => {
    setDocInSearch(activeFile)
  }, [activeFile])

  return (
    <div className="app">
      <Sidebar nav={nav} activeFile={activeFile} onSelect={setActiveFile} />
      <main className="content">
        <MarkdownPane file={activeFile} />
      </main>
    </div>
  )
}
