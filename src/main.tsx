import { createRoot } from 'react-dom/client'
import App from './App'
import { refreshArt } from './core/art'
import { startAppearance } from './core/appearance'
startAppearance()
void refreshArt()
import './styles/base.css'
import './styles/planner.css'
import './styles/world.css'
import './styles/mobile.css'
import './styles/guide.css'
import './styles/shell.css'
import './styles/builder.css'
import './styles/appearance.css'
import './styles/ficsit.css'
createRoot(document.getElementById('root')!).render(<App />)
