import { useState } from 'react'
import { Blocks, Bot, ChevronRight, Check, Copy, Map, Radio, Layers, ArrowRight } from 'lucide-react'
import { Button, Modal } from './UI'
import { IconImport } from './Picture'
import { Setup, Version } from './Setup'
import { isDesktop } from '../core/desktop'
import { products, recipes } from '../core/catalog'
import { handPlans } from '../core/examples'

const prompt =
  'Use Beltline to review this plan. Show me one build step at a time. Keep stacks and vents on the open roof. Leave the constructors inside. Tell me the floor and which belt or lift goes where. Wait for me to say next.'

function CopyAction({ value, label }: { value: string; label: string }) {
  const [result, set] = useState<'ready' | 'copied' | 'manual'>('ready')
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      set('copied')
    } catch {
      set('manual')
    }
  }
  return (
    <>
      <Button onClick={() => void copy()}>
        {result === 'copied' ? <Check /> : <Copy />}
        {result === 'copied' ? 'Copied' : label}
      </Button>
      {result === 'manual' && (
        <textarea
          autoFocus
          readOnly
          className="field"
          aria-label={label}
          value={value}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
    </>
  )
}

export function Guide({
  onClose,
  onTour,
  onLesson,
}: {
  onClose: () => void
  onTour: () => void
  onLesson: () => void
}) {
  return (
    <Modal title="Using Beltline" onClose={onClose} wide>
      <section className="help-section help-start">
        <Button className="primary" onClick={onTour}>
          Take the tour
        </Button>
        <Button onClick={onLesson}>Learn to build a layout</Button>
      </section>
      {isDesktop && <Setup />}
      <section className="help-section">
        <h3>Start with one iron node</h3>
        <p>
          Open a guide and choose <b>Preview this stack</b>. To keep a copy, select <b>Plan details</b> →{' '}
          <b>Add as new plan</b>.
        </p>
        {handPlans.map((e) => (
          <a className="help-example" key={e.id} href={'#kit=' + e.id} onClick={onClose}>
            <span>
              {e.name}
              <small>
                {e.short} · {e.floors} floors
              </small>
            </span>
            <ArrowRight />
          </a>
        ))}
      </section>
      <div className="help-topics">
        <details>
          <summary>
            <Blocks />
            Design your own blueprint
            <ChevronRight />
          </summary>
          <p>
            Open <b>Blueprint builder</b> and pick a size. Drag a part onto the floor, then drag from an
            orange output dot to a blue input dot. Belts find their own way and climb over each other
            when they cross. Press R to turn a part and Delete to remove it.
          </p>
          <p>
            Numbers on the belts show items per minute. <b>To fix</b> lists what is starved, jammed or
            backed up. Pick a problem to jump to it.
          </p>
          <p>
            You can design at any size. Beltline reads your newest save and tells you what to unlock
            before the game lets you place it. <b>Use this blueprint</b> adds it to a session or
            downloads the files. Boundary inputs and outputs become open belt ends.
          </p>
          <p>
            The builder handles solid parts made in smelters, foundries, constructors, assemblers and
            manufacturers. Power poles are placed for you.
          </p>
        </details>
        <details>
          <summary>
            <Layers />
            Build up and follow one belt
            <ChevronRight />
          </summary>
          <p>
            In Planner, choose <b>Stacked</b> to see all levels. Use <b>Spread floors</b> to see between
            them. This changes the preview only.
          </p>
          <p>
            On a 4 × 4 pad, compare{' '}
            <a href="#kit=plates4&view=stack" onClick={onClose}>
              5 reinforced plates/min
            </a>{' '}
            and{' '}
            <a href="#kit=plates4&rate=6&view=stack" onClick={onClose}>
              6/min
            </a>
            . The taller stack needs 12 more iron ore each minute.
          </p>
          <p>
            Choose <b>Top view</b> or press T. Click a splitter, merger or lift to follow a belt. Cyan
            shows what comes in, orange shows what goes out. Click a floor number in the trace to follow
            a lift. Choose <b>Copy connection link</b> to share that exact part and floor with your AI
            agent. Opening the link previews the route without saving a new project.
          </p>
          <p>
            In Factory guide, choose <b>Build up</b> and <b>View 3D floors</b>. Pick a floor or open{' '}
            <b>Floor drawings</b> and select a lift to see its other end.
          </p>
          <p>
            <b>Stacks and vents</b> keeps smelters and other exhaust machines on the open roof.
            Constructors can stay inside. Use <b>Include brief puffs</b> to move those up too.
          </p>
          <p>
            In <b>Game blueprints</b> choose <b>Preview starter tower</b> for the three-way split, or{' '}
            <b>Preview compact tower</b> for 5 reinforced plates/min. Each connected 5 × 5 tower has its
            own drawings. Place the miner outside. Test experimental files in a separate world.
          </p>
          <p>
            For other outputs, use the sliders in Planner to set the recipe, resource and power limits.
            The catalog covers {products.length} outputs and {recipes.length} recipes. Rounded machine
            counts share the work evenly.
          </p>
          <p>
            The opening 3D scene illustrates the production flow. Measured layouts use meters. Drag to
            orbit, right-drag to pan, and scroll to zoom. The speed control changes playback only.
          </p>
        </details>
        <details>
          <summary>
            <Map />
            Explore and place a site
            <ChevronRight />
          </summary>
          <p>
            Open <b>Save explorer</b> and choose <b>Local saves</b> or a <code>.sav</code>. Files open
            read-only in this tab. The game map and topographic view use local game art. Explored only
            follows the saved fog.
          </p>
          <p>
            In <b>Site plans</b>, place your current plan or choose an <code>.sbp</code>. Pick a tile on
            the world grid. Use <b>Find nearby fit</b>, then select a floor and walk it. Check obstacles
            and caves in game.
          </p>
          <p>
            <b>Keep site</b> saves the preview in this browser. Open a saved pin to adjust it. Your game
            save stays unchanged.
          </p>
          <p>
            In street view drag to look, move with WASD, rise with E, descend with Q and press R to land.
          </p>
        </details>
        <details hidden={isDesktop}>
          <summary>
            <Bot />
            Connect an AI agent
            <ChevronRight />
          </summary>
          <p>
            In a second terminal in this project, run <code>npm run agent</code> to start Codex with
            Beltline. For another local MCP client, use the stdio command <code>node mcp.mjs</code> in
            this folder.
          </p>
          <div className="help-commands">
            <CopyAction label="Copy command" value="npm run agent" />
            <CopyAction label="Copy prompt" value={prompt} />
          </div>
          <p>
            Open the plan name at the top, then <b>Copy plan link for AI</b>. Paste the link with your
            question. In Factory guide you can include completed steps so the agent knows where to
            resume.
          </p>
          <p>
            For a world check, choose <b>Save explorer → Local saves → Add to agent library</b>. Pick one
            save and confirm <b>Add local copy</b>. Opening a file alone keeps it out of the agent
            library.
          </p>
          <p>
            Agents with library access can read these copies. Your AI client may send data to its model
            provider. Remove unwanted copies from <code>.beltline</code>. See <code>docs/agent.md</code>{' '}
            for tools and examples.
          </p>
        </details>
        <details>
          <summary>
            <Radio />
            Connect the live monitor
            <ChevronRight />
          </summary>
          <p>
            Choose <b>Load demo</b> to try sample readings. For your game, enable{' '}
            <a href="https://ficsit.app/mod/FicsitRemoteMonitoring" target="_blank" rel="noreferrer">
              Ficsit Remote Monitoring
            </a>{' '}
            and run <code>/frm http start</code> in game chat.
          </p>
          <p>
            Enter the mod’s address in <b>Live monitor</b> and choose <b>Connect</b>. Use the monitor to
            check whether a possible bottleneck persists.
          </p>
        </details>
      </div>
      {isDesktop ? <Version /> : <IconImport />}
      <p className="fine">
        Beltline is an independent fan tool. Satisfactory belongs to Coffee Stain Studios. Keep your
        installed artwork private.
      </p>
    </Modal>
  )
}
