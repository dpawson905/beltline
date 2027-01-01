import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Box } from 'lucide-react'
import { inputId, items, machines } from '../core/catalog'
import aliases from '../core/thumbnails.json'
import { Button, Toggle } from './UI'
import { localUrl, useArt, useLibraryInfo, setArtEnabled } from '../core/art'

const valid = new Set([...Object.keys(items), ...Object.keys(machines).map(inputId)])
const renders: Record<string, string> = aliases
const Context = createContext<{
  icons: Record<string, string>
  remote: string
  setFiles: (files: File[]) => Promise<void>
}>({
  icons: {},
  remote: '',
  setFiles: async () => {},
})
function db() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('beltline-icons', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('images')
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
}
async function storeIcons(files?: File[]) {
  const idb = await db()
  try {
    return await new Promise<Record<string, Blob>>((resolve, reject) => {
      const txn = idb.transaction('images', files ? 'readwrite' : 'readonly')
      const store = txn.objectStore('images')
      if (files) {
        store.clear()
        for (const f of files) store.put(f, f.name.slice(0, -4))
      }
      const values = store.getAll(),
        keys = store.getAllKeys()
      txn.oncomplete = () =>
        resolve(Object.fromEntries(keys.result.map((k, i) => [k, values.result[i]])))
      txn.onabort = () => reject(txn.error)
    })
  } finally {
    idb.close()
  }
}
export function Pictures({ children, remote }: { children: ReactNode; remote: string }) {
  const [images, setImages] = useState<Record<string, Blob>>({})
  const [icons, setIcons] = useState<Record<string, string>>({})
  useEffect(() => {
    void storeIcons()
      .then(setImages)
      .catch(() => {})
  }, [])
  useEffect(() => {
    const urls = Object.fromEntries(Object.entries(images).map(([k, b]) => [k, URL.createObjectURL(b)]))
    setIcons(urls)
    return () => Object.values(urls).forEach((u) => URL.revokeObjectURL(u))
  }, [images])
  async function setFiles(files: File[]) {
    setImages(await storeIcons(files))
  }
  return <Context.Provider value={{ icons, remote, setFiles }}>{children}</Context.Provider>
}
export function Picture({
  id,
  size = 'small',
}: {
  id: string
  size?: 'tiny' | 'small' | 'machine' | 'product' | 'large'
}) {
  const { icons, remote } = useContext(Context)
  const key = inputId(id)
  const catalog = useArt()
  const local = icons[key] || (catalog?.icons.includes(key) ? localUrl(key + '.png', catalog) : '')
  const url =
    local || (remote && valid.has(key) ? remote + '/Icons/' + encodeURIComponent(key) + '.png' : '')
  const [failed, setFailed] = useState('')
  if (!valid.has(key))
    return (
      <span className={'picture ' + size}>
        <Box />
      </span>
    )
  return (
    <img
      className={'picture ' + size}
      alt=""
      draggable={false}
      decoding="async"
      src={url && url !== failed ? url : `${import.meta.env.BASE_URL}models/${renders[id] ?? id}.webp`}
      onError={() => setFailed(url)}
    />
  )
}
export function IconImport() {
  const { icons, setFiles, remote } = useContext(Context)
  const n = Object.keys(icons).length
  const enabled = useArt(),
    info = useLibraryInfo()
  const [error, setError] = useState('')
  async function handle(files: FileList | null) {
    const pngs = Array.from(files ?? []).filter(
      (f) => f.type === 'image/png' && f.size < 4_194_304 && valid.has(f.name.slice(0, -4)),
    )
    if (!pngs.length) {
      setError('No matching PNGs. Select files named like Desc_OreIron_C.png.')
      return
    }
    try {
      await setFiles(pngs)
      setError('')
    } catch {
      setError('Could not store the icons. Check browser storage and try again.')
    }
  }
  return (
    <section className="help-section">
      <h3>Local game art</h3>
      {info ? (
        <>
          <Toggle value={!!enabled} onChange={setArtEnabled}>
            Use my installed artwork
          </Toggle>
          <p>
            {info.icons.length} icons · {Object.keys(info.models ?? {}).length} model parts ·{' '}
            {info.cargo?.length ?? 0} conveyor items. These stay in your private cache. Run{' '}
            <code>npm run assets</code> to refresh after a game update.
          </p>
        </>
      ) : (
        <p>
          Run <code>npm run assets</code> from the project with the .NET 10 SDK to use your installed
          game’s artwork. Then reload this page.
        </p>
      )}
      <h4>Icon overrides</h4>
      <p>
        {n
          ? `${n} matching PNGs saved in this browser.`
          : enabled
            ? 'Your local icons are available.'
            : remote
              ? 'Using icons from your connected monitor.'
              : 'Beltline uses original fallback renders.'}{' '}
        Load matching PNGs from your client’s <code>FactoryGame/Mods/FicsitRemoteMonitoring/Icons</code>{' '}
        folder. You can select all the files at once.
      </p>
      <div className="row">
        <label className="button file-button">
          Choose icons
          <input
            type="file"
            multiple
            accept="image/png"
            onChange={(e) => {
              void handle(e.target.files)
              e.target.value = ''
            }}
          />
        </label>
        {n > 0 && (
          <Button onClick={() => void setFiles([]).catch(() => setError('Could not remove the icons.'))}>
            Clear icons
          </Button>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
