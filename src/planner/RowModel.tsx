import { useMemo, useState } from 'react'
import type { BlueprintRow } from '../core/nativeRows'
import { decodeBytes } from '../core/rowArchive'
import { useArt } from '../core/art'
import { parseFile } from '../world/parse'
import { worldLayout } from '../world/layout'
import { nameOfPlace } from '../world/data'
import FactoryView from '../components/FactoryView'

export default function RowModel({ row }: { row: BlueprintRow }) {
  const [selected, pick] = useState<string | null>(null)
  const art = useArt()
  const preview = useMemo(() => {
    try {
      const world = parseFile(row.name + '.sbp', decodeBytes(row.main).buffer)
      const layout = worldLayout(world, undefined, art)
      layout.width = Math.max(10, layout.width - 7)
      layout.depth = Math.max(10, layout.depth - 7)
      return { layout, world }
    } catch {
      return undefined
    }
  }, [row, art])
  if (!preview) return <p role="alert">This preview could not open. Try the file in Save explorer.</p>
  const focus = preview.world.places.find((p) => p.id === selected)
  return (
    <div className="row-model">
      <FactoryView name={row.name} layout={preview.layout} selected={selected} onPick={pick} />
      {focus && <span className="surface">{nameOfPlace(focus)}</span>}
    </div>
  )
}
