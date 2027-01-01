import { items } from './catalog'

// Capacity per fully loaded round trip. Times must include loading, waiting
// and unloading. This is a lower bound, independent of platform throughput.
export function fleet(item: string, rate: number, minutes: number, cars: number) {
  const { stack, fluid } = items[item]
  const cargo = rate * minutes
  const carCount = Math.ceil(cargo / (fluid ? 2400 : 32 * stack))
  const rows: [string, number][] = [
    [`Trains with ${cars} car${cars === 1 ? '' : 's'}`, Math.ceil(carCount / cars)],
    ['Freight cars required', carCount],
  ]
  if (fluid) rows.push(['Fluid trucks', Math.ceil(cargo / 3200)])
  else
    rows.push(
      ['Trucks', Math.ceil(cargo / (48 * stack))],
      ['Tractors', Math.ceil(cargo / (25 * stack))],
      ['Drones', Math.ceil(cargo / (9 * stack))],
    )
  return rows
}
