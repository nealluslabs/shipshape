import { NavGroup } from '../nav'

interface Props {
  nav: NavGroup[]
  activeFile: string
  onSelect: (file: string) => void
}

export default function Sidebar({ nav, activeFile, onSelect }: Props) {
  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <span className="sidebar-logo">ShipShape</span>
        <span className="sidebar-subtitle">Review Dashboard</span>
      </div>
      <nav className="sidebar-nav">
        {nav.map((group) => (
          <div key={group.group} className="nav-group">
            <div className="nav-group-label">{group.group}</div>
            {group.items.map((item) => (
              <button
                key={item.file}
                className={`nav-item${activeFile === item.file ? ' active' : ''}`}
                onClick={() => onSelect(item.file)}
              >
                {item.label}
              </button>
            ))}
          </div>
        ))}
      </nav>
    </aside>
  )
}
