import { provideKit } from '../../scripts/kit.ts'

// The blueprint library reads its data from files next to it. In a page those
// files come along with the program. See src/desktop/files.ts.
const folder = '/node_modules/satisfactory-blueprints/src/'
const parts = import.meta.glob([
  '/node_modules/satisfactory-blueprints/src/generators/machine-row.ts',
  '/node_modules/satisfactory-blueprints/src/analysis/check.ts',
  '/node_modules/satisfactory-blueprints/src/data/machines.ts',
  '/node_modules/satisfactory-blueprints/src/{builder,connectors,geometry}.ts',
])
provideKit((name) => parts[folder + name + '.ts']())
