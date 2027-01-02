import { useEffect, useState } from 'react'
import { AppProvider, useApp } from './app/AppContext'
import { InstallButton } from './components/InstallButton'
import { RunPage } from './features/RunPage'
import { StopsPage } from './features/StopsPage'
import { FatiguePage } from './features/FatiguePage'
import { ChepKegsPage } from './features/ChepKegsPage'
import { SummaryPage } from './features/SummaryPage'
import { FleetWorkspace } from './fleet/FleetWorkspace'
import { BridgeAlert } from './bridges/BridgeAlert'

type TabKey = 'fleet' | 'run' | 'stops' | 'fatigue' | 'chep' | 'summary'

function Shell() {
  const [tab, setTab] = useState<TabKey>('fleet')
  const { state, fatigue, toasts, dismissToast } = useApp()
  const [bridgeDock, setBridgeDock] = useState<HTMLDivElement | null>(null)
  const [bottomNav, setBottomNav] = useState<HTMLElement | null>(null)

  useEffect(() => {
    if (!bottomNav) return
    const update = () => {
      document.documentElement.style.setProperty('--bottom-dock-height', Math.ceil(bottomNav.getBoundingClientRect().height) + 'px')
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(bottomNav)
    return () => observer.disconnect()
  }, [bottomNav])

  useEffect(() => {
    window.scrollTo(0, 0)
    document.querySelector('.main')?.scrollTo(0, 0)
  }, [tab])

  const chepDockets = state.runStops.filter((e) => e.chepOff !== e.chepOn).length
  const fatigueWarn = fatigue.alertState === 'due' || fatigue.alertState === 'soon'

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar__left">
          <span className="topbar__brand">BevChain Ops</span>
          <span className="pill pill--amber">ALPHA / BETA</span>
        </div>
        <div className="topbar__right">
          {state.settings.gpsTrackingEnabled && <span className="pill pill--green">GPS</span>}
          <InstallButton compact />
        </div>
      </header>

      <div className="alpha-banner">
        <span>
          <strong>Alpha / Beta – not final product.</strong> Works offline on-device.
        </span>
        <span>Eagle Farm · SEQ</span>
      </div>

      {toasts.length > 0 && (
        <div className="toast-wrap" role="status" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className="toast">
              <span>{t.text}</span>
              <button type="button" className="btn btn--sm btn--ghost" onClick={() => dismissToast(t.id)}>
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      <BridgeAlert dock={bridgeDock} />

      <main className="main">
        {tab === 'fleet' && <FleetWorkspace goToTab={setTab} />}
        {tab === 'run' && <RunPage />}
        {tab === 'stops' && <StopsPage />}
        {tab === 'fatigue' && <FatiguePage />}
        {tab === 'chep' && <ChepKegsPage />}
        {tab === 'summary' && <SummaryPage />}
      </main>

      <nav className="bottom-nav" aria-label="Main navigation" ref={setBottomNav}>
        <div className="bridge-dock" ref={setBridgeDock} />
        <div className="bottom-nav__inner">
          <button
            type="button"
            className={`nav-btn ${tab === 'fleet' ? 'nav-btn--active' : ''}`}
            onClick={() => setTab('fleet')}
          >
            <span className="nav-btn__icon">🗂️</span>
            <span>Fleet</span>
          </button>
          <button
            type="button"
            className={`nav-btn ${tab === 'run' ? 'nav-btn--active' : ''}`}
            onClick={() => setTab('run')}
          >
            <span className="nav-btn__icon">🚚</span>
            <span>Run</span>
            {state.runStops.filter((e) => !e.departedAt).length > 0 && (
              <span className="nav-badge">{state.runStops.filter((e) => !e.departedAt).length}</span>
            )}
          </button>
          <button
            type="button"
            className={`nav-btn ${tab === 'stops' ? 'nav-btn--active' : ''}`}
            onClick={() => setTab('stops')}
          >
            <span className="nav-btn__icon">📍</span>
            <span>Stops</span>
          </button>
          <button
            type="button"
            className={`nav-btn ${tab === 'fatigue' ? 'nav-btn--active' : ''}`}
            onClick={() => setTab('fatigue')}
          >
            <span className="nav-btn__icon">⏱️</span>
            <span>Fatigue</span>
            {fatigueWarn && <span className="nav-badge">!</span>}
          </button>
          <button
            type="button"
            className={`nav-btn ${tab === 'chep' ? 'nav-btn--active' : ''}`}
            onClick={() => setTab('chep')}
          >
            <span className="nav-btn__icon">📦</span>
            <span>CHEP</span>
            {chepDockets > 0 && <span className="nav-badge">{chepDockets}</span>}
          </button>
          <button
            type="button"
            className={`nav-btn ${tab === 'summary' ? 'nav-btn--active' : ''}`}
            onClick={() => setTab('summary')}
          >
            <span className="nav-btn__icon">📋</span>
            <span>Summary</span>
          </button>
        </div>
      </nav>
    </div>
  )
}

export default function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  )
}
