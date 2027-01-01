export type Row = (number | string | undefined)[]
export function csv(rows: Row[]) {
  const cell = (v: Row[number]) => {
    const text = typeof v === 'string' ? v.replace(/^[=+\-@\t\r]/, "'$&") : String(v ?? '')
    return '"' + text.replaceAll('"', '""') + '"'
  }
  return rows.map((row) => row.map(cell).join(',')).join('\r\n')
}
