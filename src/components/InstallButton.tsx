import { useState, useSyncExternalStore } from 'react'
import { detectInstallPlatform, installController } from '../services/install'

export function InstallButton({ compact = true }: { compact?: boolean }) {
  const state = useSyncExternalStore(
    (cb) => (installController ? installController.subscribe(cb) : () => {}),
    () => (installController ? installController.getSnapshot() : { hidden: true, canPrompt: false, prompting: false }),
  )
  const [showHint, setShowHint] = useState(false)

  if (state.hidden) return null

  const platform =
    typeof navigator !== 'undefined'
      ? detectInstallPlatform(navigator.userAgent, navigator.maxTouchPoints)
      : 'other'

  async function onTap() {
    if (!installController) return
    const result = await installController.install()
    if (result === 'manual' || result === 'dismissed') {
      setShowHint(true)
    }
  }

  return (
    <>
      <button
        type="button"
        className={compact ? 'btn btn--primary btn--sm' : 'btn btn--primary btn--full'}
        onClick={onTap}
        disabled={state.prompting}
      >
        {state.prompting ? 'Installing…' : compact ? 'Install' : 'Install BevChain Ops'}
      </button>

      {showHint && (
        <div className="modal-backdrop" onClick={() => setShowHint(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="row row--between">
              <h2>Install BevChain Ops on your phone</h2>
              <button type="button" className="btn btn--sm btn--ghost" onClick={() => setShowHint(false)}>
                Close
              </button>
            </div>
            {platform === 'ios' ? (
              <div className="col small">
                <p>1. Open this page in <strong>Safari</strong>.</p>
                <p>2. Tap the <strong>Share</strong> button at the bottom.</p>
                <p>3. Tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</p>
              </div>
            ) : platform === 'android' ? (
              <div className="col small">
                <p>1. Open this page in <strong>Chrome</strong> on your Pixel.</p>
                <p>2. Tap the <strong>⋮ menu</strong> in the top-right corner.</p>
                <p>3. Tap <strong>Install app</strong> (or <strong>Add to Home screen</strong>) and confirm.</p>
              </div>
            ) : (
              <div className="col small">
                <p>In Chrome or Edge, click the <strong>Install</strong> icon in the address bar, or open the browser menu and select <strong>Install BevChain Ops</strong>.</p>
              </div>
            )}
            <p className="xs muted">Once installed, BevChain Ops runs full-screen and works offline in the cab.</p>
          </div>
        </div>
      )}
    </>
  )
}
