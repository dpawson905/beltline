// The pinned MIT package ships TypeScript sources, so its parts are loaded one by
// one. Node reads them where they are installed. The desktop app brings its own.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Load = (name: string) => Promise<any>
let load: Load = async (name) => {
  const tool = 'tsx/esm/api'
  const { tsImport } = (await import(/* @vite-ignore */ tool)) as typeof import('tsx/esm/api')
  return tsImport('satisfactory-blueprints/src/' + name + '.ts', import.meta.url)
}
export const kitPart: Load = (name) => load(name)
export const provideKit = (next: Load) => {
  load = next
}
