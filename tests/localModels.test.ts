import { expect, it } from 'vitest'
import { surfacePaint } from '../src/scene/localModels'

it('uses the game tint for iron and steel without rendering the inherited albedo test chart', () => {
  expect(surfacePaint({ color: 'TX_DefaultAlbedo_01_256', tint: 'DADFEC' })).toEqual({
    albedo: undefined,
    pigment: 0xdadfec,
  })
  expect(surfacePaint({ color: 'TX_DefaultAlbedo_01_1024', tint: '6F6D71' })).toEqual({
    albedo: undefined,
    pigment: 0x6f6d71,
  })
  expect(surfacePaint({ tint: 'C6C7C9' }).pigment).toBe(0xc6c7c9)
})

it('keeps the actual albedo for textured parts and ignores invalid tint strings', () => {
  expect(surfacePaint({ color: 'TX_IronRod_BC_256', tint: 'invalid' })).toEqual({
    albedo: 'TX_IronRod_BC_256',
    pigment: undefined,
  })
  expect(surfacePaint({ color: 'TX_Petroleum_01_BC_256', tint: 'ffffff' })).toEqual({
    albedo: 'TX_Petroleum_01_BC_256',
    pigment: 0xffffff,
  })
})
