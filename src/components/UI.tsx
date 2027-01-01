import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type ButtonHTMLAttributes,
  type Dispatch,
  type SetStateAction,
} from 'react'
import {
  Check,
  ChevronDown,
  ChevronUp,
  Minus,
  Plus,
  Scan,
  Search,
  X,
  type LucideIcon,
} from 'lucide-react'
import { fmt } from '../core/catalog'

export function IconButton({
  label,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      {...props}
      className={`icon-button ${props.className ?? ''}`}
    >
      {children}
    </button>
  )
}
export function Button({ children, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...props} className={`button ${className}`}>
      {children}
    </button>
  )
}

export function Tabs<T extends string>({
  value,
  onChange,
  tabs,
  label,
  className = '',
}: {
  value: T
  onChange: (value: T) => void
  tabs: readonly (readonly [T, string, LucideIcon])[]
  label: string
  className?: string
}) {
  return (
    <nav aria-label={label} className={`tabs ${className}`}>
      {tabs.map(([id, name, Icon]) => (
        <button type="button" key={id} onClick={() => onChange(id)} aria-pressed={value === id}>
          <Icon />
          <span>{name}</span>
        </button>
      ))}
    </nav>
  )
}
export function Modal({
  title,
  children,
  onClose,
  actions,
  wide = false,
}: {
  title: string
  children: ReactNode
  onClose: () => void
  actions?: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    el.querySelector<HTMLInputElement>('[data-focus]')?.focus()
    return () => {
      el.close()
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="modal-shell">
        <div className="dialog-title">
          <h2>{title}</h2>
          <IconButton onClick={onClose} label="Close">
            <X />
          </IconButton>
        </div>
        <div className="modal-body">{children}</div>
        {actions && <div className="dialog-actions">{actions}</div>}
      </div>
    </dialog>
  )
}
export function useDismiss<T extends HTMLElement>(open: boolean, onClose: () => void) {
  const ref = useRef<T>(null)
  const fn = useRef(onClose)
  useEffect(() => {
    fn.current = onClose
  })
  useEffect(() => {
    if (!open) return
    function onPointer(e: PointerEvent) {
      if (!ref.current?.contains(e.target as Node)) fn.current()
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') fn.current()
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  return ref
}
export function SearchField({
  label,
  value,
  onChange,
  focus = false,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  focus?: boolean
}) {
  return (
    <label className="search field">
      <Search />
      <input
        data-focus={focus ? '' : undefined}
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <IconButton label="Clear search" onClick={() => onChange('')}>
          <X />
        </IconButton>
      )}
    </label>
  )
}
export function Toggle({
  value,
  onChange,
  children,
}: {
  value: boolean
  onChange: (checked: boolean) => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      className="toggle"
      role="switch"
      aria-checked={value}
      onClick={() => onChange(!value)}
    >
      {children}
      <span className="track" />
    </button>
  )
}
export function Select({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: readonly (readonly [string | number, string])[]
  value: string | number
  onChange: (value: string) => void
}) {
  return (
    <div className="select field">
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
      <ChevronDown />
    </div>
  )
}

export function AmountInput({
  value,
  onChange,
  label,
  min = 0,
  max = 1e12,
  placeholder,
  className = '',
  step = 'any',
  suffix,
}: {
  value: number | null
  onChange: (n: number | null) => void
  label: string
  min?: number
  max?: number
  placeholder?: string
  className?: string
  step?: string
  suffix?: string
}) {
  const [draft, setDraft] = useState<string | null>(null)
  function commit() {
    if (draft !== null) {
      if (draft === '' && placeholder) onChange(null)
      else if (draft !== '' && Number.isFinite(+draft))
        onChange(Math.min(max, Math.max(min, Number(draft))))
    }
    setDraft(null)
  }
  const text = draft ?? (value === null ? '' : String(value))
  return (
    <div className={'amount ' + className}>
      <input
        className="number"
        type="number"
        min={min}
        max={max}
        aria-label={label}
        value={text}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        step={step}
        placeholder={placeholder}
        inputMode="decimal"
        style={suffix ? { width: Math.min(8, Math.max(1, text.length)) + 0.35 + 'ch' } : undefined}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            e.currentTarget.blur()
          }
          if (e.key === 'Escape') {
            e.stopPropagation()
            setDraft(null)
          }
        }}
      />
      {suffix && <span className="muted">{suffix}</span>}
    </div>
  )
}
export function Sidebar({
  title,
  children,
  actions,
  preview,
  expanded,
  setExpanded,
  className = '',
}: {
  title: string
  children: ReactNode
  actions?: ReactNode
  preview?: ReactNode
  expanded: boolean
  setExpanded: Dispatch<SetStateAction<boolean>>
  className?: string
}) {
  return (
    <>
      {expanded && <div className="side-scrim" onClick={() => setExpanded(false)} />}
      <aside className={`sidebar surface ${className} ${expanded ? 'expanded' : ''}`}>
        <div className="sidebar-heading">
          <h1>{title}</h1>
          <div className="heading-actions">
            {actions}
            <IconButton
              label={expanded ? 'Collapse panel' : 'Expand panel'}
              className="panel-toggle"
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? <ChevronDown /> : <ChevronUp />}
            </IconButton>
          </div>
        </div>
        {preview && <div className="panel-preview">{preview}</div>}
        <div className="panel-details">{children}</div>
      </aside>
    </>
  )
}
export function ZoomButtons({
  value,
  zoom,
  reset,
}: {
  value: number
  zoom: (factor: number) => void
  reset: () => void
}) {
  return (
    <>
      <IconButton label="Zoom out" onClick={() => zoom(1 / 1.2)}>
        <Minus />
      </IconButton>
      <button className="zoom-label" title="Reset zoom" onClick={reset}>
        {fmt(value, 0)}%
      </button>
      <IconButton label="Zoom in" onClick={() => zoom(1.2)}>
        <Plus />
      </IconButton>
      <i className="divider" />
      <IconButton label="Fit to view" onClick={reset}>
        <Scan />
      </IconButton>
    </>
  )
}
export function Status({
  text,
  kind = 'good',
}: {
  text: string
  kind?: 'good' | 'bad' | 'warn' | 'inactive'
}) {
  return (
    <span className="status">
      <i className={'signal ' + kind} />
      {text}
    </span>
  )
}
export function CheckButton({
  checked,
  onChange,
  children,
}: {
  checked: boolean
  onChange: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={onChange}
      className="check-row"
    >
      <i className="check">{checked ? <Check /> : null}</i>
      {children}
    </button>
  )
}
