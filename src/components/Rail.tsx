import type { LucideIcon } from 'lucide-react'

export type RailItem<T extends string> = readonly [T, string, string, LucideIcon]
// The main navigation: down the side on a computer, along the bottom on a phone.
export function Rail<T extends string>({
  items,
  value,
  onChange,
}: {
  items: readonly RailItem<T>[]
  value: T
  onChange: (id: T) => void
}) {
  return (
    <nav aria-label="Workspace" className="rail">
      {items.map(([id, name, short, Icon]) => (
        <button
          type="button"
          key={id}
          title={name}
          aria-label={name}
          aria-pressed={value === id}
          data-page={id}
          onClick={() => onChange(id)}
        >
          <Icon />
          <span aria-hidden>{short}</span>
        </button>
      ))}
    </nav>
  )
}
