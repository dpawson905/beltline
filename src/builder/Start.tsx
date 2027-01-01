import { useRef, useState } from 'react'
import {
  Combine,
  Factory,
  FilePlus2,
  FolderInput,
  GraduationCap,
  Lock,
  Puzzle,
  Star,
  Trash2,
} from 'lucide-react'
import { designers, nameOf } from '../core/catalog'
import { Button, IconButton } from '../components/UI'
import { Picture } from '../components/Picture'
import type { Designs } from './designs'
import type { Factories } from './factories'
import { lessons, type Lesson } from './lessons'
import { designerRecipe, hasUnlocked, locksOf, unlockLabel } from './unlocks'
import { emptyBoard, readBoard, type Board } from './workshop'

export const Stars = ({ n }: { n: number }) => (
  <span className="bp-stars" aria-label={`${n} of 3 stars`} role="img">
    {[1, 2, 3].map((i) => (
      <Star key={i} fill={i <= n ? 'currentColor' : 'none'} data-lit={i <= n || undefined} />
    ))}
  </span>
)
export function Start({
  designs,
  factories,
  openFactory,
  done,
  planName,
  fromPlan,
  learn,
  close,
  say,
}: {
  designs: Designs
  factories: Factories
  // Without an id, start a new one.
  openFactory: (id?: string) => void
  done?: string[]
  planName: string
  fromPlan: () => void
  learn: (l: Lesson) => void
  close?: () => void
  say: (text: string) => void
}) {
  const file = useRef<HTMLInputElement>(null)
  const [asking, ask] = useState('')
  const next = lessons.find((l) => !designs.stars[l.id])
  const saved = designs.designs.filter((d) => !d.board.lesson)
  const make = (b: Board) => {
    if (designs.full) say('Your shelf is full. Remove a design to make room.')
    else designs.create(b)
  }
  return (
    <div className="document bp-start">
      <div className="bp-start-inner">
        <header>
          <div>
            <h1>Blueprint builder</h1>
            <p>Place machines, snap belts together and watch your factory run before you build it.</p>
          </div>
          {close && <Button onClick={close}>Back to my design</Button>}
        </header>
        <section>
          <h2>
            <GraduationCap /> Learn by building
          </h2>
          <div className="bp-cards">
            {lessons.map((l, i) => (
              <button
                key={l.id}
                className={'bp-card surface' + (l === next ? ' next' : '')}
                onClick={() => learn(l)}
              >
                <Picture id={l.board.goal!.item} size="product" />
                <span>
                  <b>
                    {i + 1}. {l.name}
                  </b>
                  <small>{l.goal}</small>
                </span>
                <Stars n={designs.stars[l.id] ?? 0} />
              </button>
            ))}
          </div>
        </section>
        <section>
          <h2>
            <FilePlus2 /> Start a blueprint
          </h2>
          <div className="bp-cards sizes">
            {designers.map((size, i) => {
              const recipe = designerRecipe(i + 1)
              const locked = !!done && !hasUnlocked(recipe, done)
              return (
                <button
                  key={size}
                  className="bp-card surface"
                  onClick={() => make({ ...emptyBoard('My blueprint', i + 1) })}
                >
                  <span className={'bp-size s' + (i + 1)} aria-hidden />
                  <span>
                    <b>
                      Mk.{i + 1} · {size / 8} × {size / 8} foundations
                    </b>
                    <small>
                      {locked ? (
                        <>
                          <Lock /> Build now, place after {unlockLabel(recipe)}
                        </>
                      ) : done ? (
                        'Unlocked in your save'
                      ) : (
                        unlockLabel(recipe)
                      )}
                    </small>
                  </span>
                </button>
              )
            })}
            <button className="bp-card surface" onClick={fromPlan}>
              <Puzzle className="bp-glyph" />
              <span>
                <b>Puzzle from my plan</b>
                <small>Get the machines for “{planName}” and fit them together yourself.</small>
              </span>
            </button>
          </div>
        </section>
        <section>
          <h2>My blueprints</h2>
          {saved.length > 0 && (
            <div className="bp-shelf">
              {saved.map((d) => {
                const locks = done ? locksOf(d.board, done).filter((l) => l.milestone) : []
                return (
                  <div className="bp-saved surface" key={d.id}>
                    <button onClick={() => designs.select(d.id)}>
                      {d.board.goal && <Picture id={d.board.goal.item} />}
                      <span>
                        <b>{d.board.name}</b>
                        <small>
                          Mk.{d.board.tier} · {d.board.parts.length} parts
                          {d.board.goal ? ' · ' + nameOf(d.board.goal.item) : ''}
                        </small>
                        {locks.length > 0 && (
                          <small className="bp-locked">
                            <Lock /> Locked until {locks[0].label}
                          </small>
                        )}
                      </span>
                    </button>
                    {asking === d.id ? (
                      <Button
                        className="subtle"
                        onClick={() => {
                          const used = factories.usedIn(d.id)
                          ask('')
                          if (used)
                            say(`${d.board.name} is part of ${used}. Take it out of that factory first.`)
                          else designs.remove(d.id)
                        }}
                      >
                        Remove for good
                      </Button>
                    ) : (
                      <IconButton label={'Remove ' + d.board.name} onClick={() => ask(d.id)}>
                        <Trash2 />
                      </IconButton>
                    )}
                  </div>
                )
              })}
            </div>
          )}
          {!saved.length && <p>Designs you start are kept here, in this browser.</p>}
          <Button onClick={() => file.current?.click()}>
            <FolderInput /> Open a design file
          </Button>
          <input
            ref={file}
            type="file"
            hidden
            accept=".json"
            aria-label="Open a design file"
            onChange={(e) => {
              const picked = e.target.files?.[0]
              e.target.value = ''
              if (!picked || picked.size > 1e6) return
              void picked
                .text()
                .then((text) => make(readBoard((JSON.parse(text) as { design?: unknown }).design)))
                .catch(() => say('That file is not a Beltline blueprint design.'))
            }}
          />
        </section>
        <section>
          <h2>
            <Combine /> My factories
          </h2>
          <p className="bp-lead">
            Connect your blueprints into one factory and see what is missing before you place anything.
          </p>
          {factories.list.length > 0 && (
            <div className="bp-shelf">
              {factories.list.map((f) => (
                <div className="bp-saved surface" key={f.id}>
                  <button onClick={() => openFactory(f.id)}>
                    <Factory className="bp-glyph" />
                    <span>
                      <b>{f.site.name}</b>
                      <small>
                        {f.site.blocks.length} blueprint{f.site.blocks.length === 1 ? '' : 's'} ·{' '}
                        {f.site.links.length} connection{f.site.links.length === 1 ? '' : 's'}
                      </small>
                    </span>
                  </button>
                  {asking === f.id ? (
                    <Button className="subtle" onClick={() => factories.remove(f.id)}>
                      Remove for good
                    </Button>
                  ) : (
                    <IconButton label={'Remove ' + f.site.name} onClick={() => ask(f.id)}>
                      <Trash2 />
                    </IconButton>
                  )}
                </div>
              ))}
            </div>
          )}
          <Button
            onClick={() =>
              factories.full ? say('Remove a factory to make room for a new one.') : openFactory()
            }
          >
            <Combine /> Join blueprints
          </Button>
        </section>
      </div>
    </div>
  )
}
