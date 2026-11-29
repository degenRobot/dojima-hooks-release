// First: the stylesheets, ending with the shared theme, load before any component pulls theme.css in early.
import './labsStyles'
import { useSyncExternalStore } from 'react'
import { LabsMasthead } from './brand/LabsMasthead'
import { ErrorBoundary } from './components/ErrorBoundary'
import { resolveRoute } from './routes'
import { HooksLab } from './pages/HooksLab'
import { Playground } from './pages/Playground'
import { HowItWorks } from './pages/HowItWorks'
import { Toaster } from './kit/toast'
import { useRefreshOnEvents } from './hooks/live'

function subscribe(update: () => void) {
  window.addEventListener('hashchange', update)
  return () => window.removeEventListener('hashchange', update)
}

export default function App() {
  useRefreshOnEvents()
  const route = useSyncExternalStore(subscribe, () => resolveRoute(window.location.hash))
  const section = route.startsWith('/trade/') ? '/trade' : route
  return (
    <div className="desk desk-app">
      <LabsMasthead section={section} />
      <main className="desk-main labs">
        <ErrorBoundary scope="Hooks" resetKey={section}>
          {route === '/labs/playground' ? <Playground /> : route === '/labs/how' ? <HowItWorks /> : <HooksLab />}
        </ErrorBoundary>
      </main>
      <Toaster />
      <footer className="desk-footer">
        <span>RISE testnet, chain 11155931 · test funds only</span>
        {import.meta.env.BASE_URL !== '/' && (
          <>
            <a href="/">All Labs</a>
            <a href="/book/">Synthetic Book</a>
          </>
        )}
        <a href="https://github.com/degenRobot/rise-improvement-proposals" rel="noopener">
          RIPs ↗
        </a>
        <a href="https://www.dojima-fi.xyz">Dojima Finance</a>
      </footer>
    </div>
  )
}
