import { useState } from 'react'
import { Monitor, Sun, Moon, Check } from 'lucide-react'
import { useAppearance, setAppearance, useDark } from '../core/appearance'
import { IconButton, useDismiss } from './UI'

const modes = [
  ['system', 'System', Monitor],
  ['light', 'Light', Sun],
  ['dark', 'Dark', Moon],
] as const
export function AppearanceMenu() {
  const [open, show] = useState(false)
  const ref = useDismiss<HTMLDivElement>(open, () => show(false))
  const choice = useAppearance()
  const dark = useDark()
  const Icon = choice === 'system' ? Monitor : dark ? Moon : Sun
  return (
    <div className="theme-menu" ref={ref}>
      <IconButton label="Appearance" aria-expanded={open} title="Appearance" onClick={() => show(!open)}>
        <Icon />
      </IconButton>
      {open && (
        <div role="group" aria-label="Color theme" className="surface pop">
          <small>Appearance</small>
          {modes.map(([value, label, Symbol]) => (
            <button
              key={value}
              type="button"
              aria-pressed={choice === value}
              onClick={() => {
                setAppearance(value)
                show(false)
                ref.current?.querySelector('button')?.focus()
              }}
            >
              <Symbol />
              {label}
              {choice === value && <Check />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
