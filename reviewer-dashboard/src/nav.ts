export interface NavItem {
  label: string
  file: string
}

export interface NavGroup {
  group: string
  items: NavItem[]
}

export const nav: NavGroup[] = [
  {
    group: 'Overview',
    items: [
      { label: 'Audit Report', file: 'audit_report.md' },
      { label: 'Orientation Guide', file: 'orientation_report.md' },
      { label: 'AI Cost Analysis', file: 'ai_cost_analysis.md' },
      { label: 'Discovery Writeup', file: 'discovery_writeup.md' },
    ],
  },
  {
    group: 'Category Improvements',
    items: [
      { label: 'Cat 1 – Improvement', file: 'cat1-improvement.md' },
      { label: 'Cat 2 – Improvement', file: 'cat2-improvement.md' },
      { label: 'Cat 3 – Improvement', file: 'cat3-improvement.md' },
      { label: 'Cat 4 – Improvement', file: 'cat4-improvement.md' },
      { label: 'Cat 5 – Improvement', file: 'cat5-improvement.md' },
      { label: 'Cat 6 – Improvement', file: 'cat6-improvement.md' },
      { label: 'Cat 7 – Improvement', file: 'cat7-improvement.md' },
    ],
  },
  {
    group: 'Security (Cat 8)',
    items: [
      { label: 'Security Audit', file: 'cat8-security-audit.md' },
      { label: 'Security Improvement', file: 'cat8-security-improvement.md' },
      { label: 'Probe Instructions', file: 'cat8-probe-instructions.md' },
      { label: 'Latest Probe Report', file: 'probe-latest-report.md' },
      { label: 'Probe Results JSON', file: 'probe-results-json.md' },
    ],
  },
]

export const defaultFile = nav[0].items[0].file
