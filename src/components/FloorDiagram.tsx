import { nameOf, fmt, unit, portName } from '../core/catalog.ts'
import { sheetPosition, type Sheet, type SheetPath } from '../core/sheet.ts'

const pts = ([x, , z]: number[]) => x + ',' + z
const routeColor = (line: SheetPath) => (line.pipe ? '#267dc0' : line.bridge ? '#743cb0' : '#304657')

function Arrow({ line: l }: { line: SheetPath }) {
  const lengths = l.points
    .slice(1)
    .map(([x, , z], i) => Math.hypot(x - l.points[i][0], z - l.points[i][2]))
  const max = Math.max(...lengths)
  if (max < 4.75) return null
  const i = lengths.indexOf(max)
  const [a, , b] = l.points[i],
    [x, , z] = l.points[i + 1]
  const angle = (Math.atan2(z - b, x - a) * 180) / Math.PI
  return (
    <path
      transform={`translate(${(a + x) / 2} ${(b + z) / 2}) rotate(${angle})`}
      d="M -1.18 -1.17 L .93 0 L -1.18 1.17"
      fill="none"
      stroke="white"
      strokeWidth=".51"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  )
}

function column(i: number): string {
  return (i >= 26 ? column(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26))
}

export function FloorDiagram({
  sheet: s,
  select,
  selected,
  item,
}: {
  sheet: Sheet
  selected?: string
  select?: (id: string) => void
  item?: string
}) {
  const { deck: d } = s
  const inlet = (l: SheetPath) => l.from === 'input' || l.from.startsWith('source-')
  const outlet = (l: SheetPath) =>
    l.to === 'output' || l.to.startsWith('output-') || l.to.endsWith('-output')
  const multiple = s.lines.filter(outlet).length > 1 || s.lines.filter(inlet).length > 1
  const active = s.parts.find((p) => p.id === selected)
  const connected = new Set(
    s.lines.filter((l) => l.from === selected || l.to === selected).flatMap((l) => [l.from, l.to]),
  )
  const lines = s.lines.toSorted((a, b) => Number(!!a.bridge) - Number(!!b.bridge))
  const matches = (l: SheetPath) =>
    active ? l.from === selected || l.to === selected : !item || item === l.item
  const relevant = new Set(s.lines.filter(matches).flatMap((l) => [l.from, l.to]))
  return (
    <svg
      className="floor-diagram"
      xmlns="http://www.w3.org/2000/svg"
      viewBox={[s.left, s.top, s.width, s.depth].join(' ')}
      role={select ? 'group' : 'img'}
      aria-label={s.title + ' top-down floor drawing'}
      width="100%"
      fontFamily="Inter, Arial, sans-serif"
      fontWeight="700"
      textAnchor="middle"
      style={{ letterSpacing: 0, background: '#e9edf3', display: 'block', borderRadius: 10 }}
    >
      <rect x={s.left} y={s.top} width={s.width} height={s.depth} fill="#e9edf3" />
      <g fill="#506276" fontSize="1.5">
        <rect
          x={d.x}
          y={d.z}
          width={d.width}
          height={d.depth}
          fill="#fff"
          stroke="#8795a5"
          strokeWidth=".2"
        />
        {Array.from({ length: d.width / 8 }, (_, i) => (
          <g key={i}>
            <text x={d.x + 4 + i * 8} y={s.top + 2.48}>
              {column(i)}
            </text>
            {i > 0 && (
              <path d={`M${d.x + 8 * i} ${d.z}v${d.depth}`} stroke="#c5d0dd" strokeWidth=".14" />
            )}
          </g>
        ))}
        {Array.from({ length: d.depth / 8 }, (_, i) => (
          <g key={i}>
            <text x={s.left + 1.85} y={d.z + 4.5 + i * 8}>
              {i + 1}
            </text>
            {i > 0 && (
              <path d={`M${d.x} ${d.z + 8 * i}h${d.width}`} stroke="#c5d0dd" strokeWidth=".14" />
            )}
          </g>
        ))}
      </g>
      {d.holes?.map(({ x, z }) => (
        <rect
          key={x + '-' + z}
          x={x - 3.92}
          y={z - 3.92}
          width={7.84}
          height={7.84}
          fill="#c4ceda"
          stroke="#97a7ba"
          strokeDasharray=".28 .4"
          strokeWidth=".15"
        >
          <title>Open · no foundation</title>
        </rect>
      ))}
      {lines.map((l) => (
        <g
          key={l.id}
          data-from={select ? l.from : undefined}
          data-to={select ? l.to : undefined}
          fill="none"
          strokeLinejoin="round"
          strokeLinecap="round"
          opacity={matches(l) ? 1 : 0.15}
        >
          <title>
            {nameOf(l.item) +
              ' · ' +
              fmt(l.rate, 3) +
              ' ' +
              unit(l.item) +
              (l.bridge ? ' · Raised belt' : '')}
          </title>
          <polyline
            stroke="#f9fbfc"
            strokeWidth={l.bridge ? 2.6 : 1.8}
            points={l.points.map(pts).join(' ')}
          />
          <polyline
            stroke={active && matches(l) ? (l.from === selected ? '#ed7513' : '#0596ab') : routeColor(l)}
            strokeWidth={active && matches(l) ? 1.54 : 1.28}
            points={l.points.map(pts).join(' ')}
          />
          <Arrow line={l} />
        </g>
      ))}
      {d.poles?.map(({ x, z, feed }) => (
        <g key={x + '-' + z}>
          <title>{feed ? 'Connect power here' : 'Power pole'}</title>
          <circle cx={x} cy={z} r={0.56} strokeWidth=".19" fill="#ffbb18" stroke="#5c4003" />
          {feed && <circle cx={x} cy={z} r={1.25} fill="none" stroke="#be6b05" strokeWidth=".36" />}
        </g>
      ))}
      {lines.map((l) => {
        const input = inlet(l)
        if (!input && !outlet(l)) return null
        const [x, , z] = input ? l.points[0] : l.points.at(-1)!
        const short = portName(l.item)
        const label = multiple && short.length <= 9 ? short : input ? 'IN' : 'OUT'
        const w = Math.max(3.7, 1.1 + 0.62 * label.length)
        return (
          <g
            key={'edge-' + l.id}
            opacity={matches(l) ? 1 : 0.25}
            fontSize={multiple ? '.98' : '1.03'}
            fontWeight="780"
          >
            <title>
              {(input ? 'Input · ' : 'Output · ') +
                nameOf(l.item) +
                ' · ' +
                fmt(l.rate, 3) +
                ' ' +
                unit(l.item)}
            </title>
            <rect
              x={x - w / 2}
              y={z - 0.82}
              width={w}
              height="1.64"
              rx=".4"
              fill={input ? '#1754a6' : '#914213'}
            />
            <text x={x} y={z + 0.36} fill="white">
              {label}
            </text>
          </g>
        )
      })}
      {s.parts.map((p) => {
        const isMachine = p.kind === 'machine',
          picked = p.id === selected
        const lit =
          picked || (active ? connected.has(p.id) : !item || relevant.has(p.id) || item === p.item)
        const fill = picked
          ? '#172332'
          : isMachine
            ? '#ffab52'
            : p.bridge
              ? '#743cb0'
              : p.kind === 'lift'
                ? '#006f70'
                : p.kind === 'pipe'
                  ? '#267dc0'
                  : '#f8fafc'
        const dark = !picked && (isMachine || p.kind === 'splitter' || p.kind === 'merger')
        const label = p.key + ' · ' + p.label + ' · ' + p.instruction + ' · ' + sheetPosition(s, p)
        const w = p.w - (isMachine ? 0.7 : 0),
          d = p.d - (isMachine ? 0.7 : 0)
        return (
          <g
            key={p.id}
            data-part={select ? p.id : undefined}
            transform={`translate(${p.x} ${p.z})`}
            opacity={lit ? 1 : 0.25}
            style={select ? { cursor: 'pointer' } : undefined}
            {...(select
              ? {
                  role: 'button',
                  tabIndex: 0,
                  'aria-label': label,
                  'aria-pressed': picked,
                  onClick: () => select(p.id),
                  onKeyDown: (e: React.KeyboardEvent) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      select(p.id)
                    }
                  },
                }
              : {})}
          >
            <title>{label}</title>
            <g transform={`rotate(${p.degrees})`}>
              <rect
                x={-w / 2}
                y={-d / 2}
                width={w}
                height={d}
                rx={isMachine ? 0.73 : p.kind === 'merger' ? d / 2 : 0.43}
                fill={fill}
                stroke={picked ? '#ee6810' : '#162739'}
                strokeWidth={picked ? 0.52 : 0.18}
                strokeDasharray={p.through ? '.42 .28' : undefined}
              />
              {p.through && (
                <rect
                  x={-w / 2 + 0.25}
                  y={-d / 2 + 0.25}
                  width={w - 0.5}
                  height={d - 0.5}
                  rx=".34"
                  stroke="white"
                  strokeWidth=".14"
                  strokeDasharray=".45 .28"
                />
              )}
              {isMachine && (
                <>
                  <path
                    d={`M${w / 2 - 1.12} -.68l.65 .68l-.65 .68`}
                    stroke={picked ? '#fff' : '#523512'}
                    strokeWidth=".37"
                    fill="none"
                  />
                  {p.top && (
                    <path
                      d={`M${-w / 2 + 0.65} ${-d / 2 + 0.54}h${w - 1.3}`}
                      stroke="#974312"
                      strokeWidth=".32"
                      strokeDasharray=".6 .34"
                    />
                  )}
                </>
              )}
            </g>
            <text
              fontSize={isMachine ? 1.98 : p.key.length > 2 ? 1.12 : 1.35}
              fill={dark ? '#152636' : '#fff'}
              x="0"
              y={isMachine ? 0.7 : 0.47}
              fontWeight="780"
            >
              {p.key}
            </text>
          </g>
        )
      })}
    </svg>
  )
}
