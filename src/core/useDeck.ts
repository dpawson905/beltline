import { useState } from 'react'
import type { Project } from './project'

// A presentation preference, separate from the production settings and
// undo history. A negative value means the guide diagram is open.
export function useDeck(project: Project, section: 'guide' | 'planner') {
  const key = 'beltline.deck.' + section
  const fingerprint = JSON.stringify([
    project.name,
    project.product,
    section === 'guide' ? project.guide?.source : undefined,
  ])
  const [active, save] = useState<number>(() => {
    const fallback = section === 'guide' ? -1 : 0
    try {
      const record = JSON.parse(localStorage.getItem(key) ?? 'null')
      if (
        record?.fingerprint === fingerprint &&
        Number.isInteger(record.value) &&
        record.value >= fallback &&
        record.value <= 24
      )
        return record.value
    } catch {
      /* Use the default view without storage. */
    }
    return fallback
  })
  function change(value: number) {
    save(value)
    try {
      localStorage.setItem(key, JSON.stringify({ fingerprint, value }))
    } catch {
      /* Current visit only. */
    }
  }
  return [active, change] as const
}
