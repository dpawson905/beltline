import { ChevronRight } from 'lucide-react'
import { nameOf } from '../core/catalog'
import { portLabels } from '../core/instructions'
import type { Sheet, SheetPart } from '../core/sheet'

export function PartLinks({
  sheet,
  part,
  pick,
}: {
  sheet: Sheet
  part: SheetPart
  pick: (id: string) => void
}) {
  const links = portLabels(sheet, part)
  if (!links.length) return null
  const uniform = links.every((link) => link.item === part.item)
  return (
    <div className="step-ports" aria-label="Connections">
      {links.map((link, j) => {
        const label = (
          <>
            <span className={link.incoming ? 'inlet' : 'outlet'}>
              {uniform ? (link.incoming ? 'In' : 'Out') : nameOf(link.item)}
            </span>
            <b>{link.label}</b>
            {link.target && <ChevronRight />}
          </>
        )
        return link.target ? (
          <button
            type="button"
            key={j}
            aria-label={'Follow ' + link.neighbor + ' · ' + nameOf(link.item)}
            onClick={() => pick(link.target!)}
          >
            {label}
          </button>
        ) : (
          <div key={j}>{label}</div>
        )
      })}
    </div>
  )
}
