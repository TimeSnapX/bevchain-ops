import { useMemo } from 'react'
import { formatBrisbaneTime } from '../domain/time'
import { useApp } from '../app/AppContext'

export function ChepKegsPage() {
  const { state, stopsById, updateRunEntry } = useApp()

  const chepTotals = useMemo(() => {
    let off = 0
    let on = 0
    let dockets = 0
    for (const e of state.runStops) {
      off += e.chepOff
      on += e.chepOn
      if (e.chepOff !== e.chepOn) dockets++
    }
    return { off, on, net: off - on, dockets }
  }, [state.runStops])

  const kegTotals = useMemo(() => {
    let del = 0
    let emp = 0
    for (const e of state.runStops) {
      del += e.kegsDelivered
      emp += e.kegsEmptyPickup
    }
    return { del, emp, net: del - emp }
  }, [state.runStops])

  const pubEntries = useMemo(
    () =>
      state.runStops.filter((e) => {
        const s = stopsById.get(e.stopId)
        return s?.category === 'pub_club' || e.kegsDelivered > 0 || e.kegsEmptyPickup > 0
      }),
    [state.runStops, stopsById],
  )

  return (
    <div className="col" style={{ gap: 12 }}>
      {/* CHEP Summary */}
      <div className={`card ${chepTotals.dockets > 0 ? 'card--red' : 'card--green'}`}>
        <div className="row row--between">
          <h2>CHEP Pallets — Daily Summary</h2>
          <span className={`pill ${chepTotals.dockets > 0 ? 'pill--red' : 'pill--green'}`}>
            {chepTotals.dockets > 0 ? `${chepTotals.dockets} Docket(s) Required` : 'All Balanced'}
          </span>
        </div>
        <div className="grid-3">
          <div className="kpi">
            <span className="kpi__label">Delivered (Off)</span>
            <span className="kpi__val">{chepTotals.off}</span>
          </div>
          <div className="kpi">
            <span className="kpi__label">Returned (On)</span>
            <span className="kpi__val">{chepTotals.on}</span>
          </div>
          <div className="kpi">
            <span className="kpi__label">Net Diff</span>
            <span className={`kpi__val ${chepTotals.net !== 0 ? 'red' : 'green'}`}>
              {chepTotals.net > 0 ? `+${chepTotals.net}` : chepTotals.net}
            </span>
          </div>
        </div>
      </div>

      {/* Per-stop CHEP list */}
      <div className="card">
        <h3>CHEP by Stop (Today&apos;s Run)</h3>
        {state.runStops.length === 0 ? (
          <p className="small muted">Add stops to today&apos;s run to track CHEP pallets in and out.</p>
        ) : (
          <div className="col" style={{ gap: 8 }}>
            {state.runStops.map((e) => {
              const s = stopsById.get(e.stopId)
              const diff = e.chepOff - e.chepOn
              return (
                <div key={e.entryId} className={`kpi ${diff !== 0 ? '' : ''}`} style={{ borderColor: diff !== 0 ? 'var(--red)' : 'var(--border)' }}>
                  <div className="row row--between">
                    <strong>
                      #{e.sequence} {s?.name ?? e.stopId}
                    </strong>
                    {diff !== 0 ? (
                      <span className="pill pill--red">DOCKET ({diff > 0 ? `+${diff}` : diff})</span>
                    ) : (
                      <span className="pill pill--green">Balanced</span>
                    )}
                  </div>
                  <div className="row row--between xs muted">
                    <span>
                      Off: <strong>{e.chepOff}</strong> · On: <strong>{e.chepOn}</strong>
                    </span>
                    <span>{e.arrivedAt ? formatBrisbaneTime(e.arrivedAt) : 'Not arrived'}</span>
                  </div>
                  {diff !== 0 && (
                    <div className="grid-2" style={{ marginTop: 4 }}>
                      <input
                        type="text"
                        className="input"
                        placeholder="CHEP Docket #"
                        value={e.chepDocketRef}
                        onChange={(ev) => updateRunEntry(e.entryId, { chepDocketRef: ev.target.value })}
                      />
                      <input
                        type="text"
                        className="input"
                        placeholder="Driver sign-off / note"
                        value={e.chepSignOff}
                        onChange={(ev) => updateRunEntry(e.entryId, { chepSignOff: ev.target.value })}
                      />
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Metro Kegs Summary */}
      <div className="card">
        <div className="row row--between">
          <h2>Metro Runs — Kegs</h2>
          <span className="pill">Pubs & Clubs</span>
        </div>
        <p className="xs muted">
          Track full keg deliveries and empty keg pickups per venue. Keg customer flags remain blank until real BevChain customer data is imported.
        </p>
        <div className="grid-3">
          <div className="kpi">
            <span className="kpi__label">Kegs Delivered</span>
            <span className="kpi__val amber">{kegTotals.del}</span>
          </div>
          <div className="kpi">
            <span className="kpi__label">Empties Pickup</span>
            <span className="kpi__val green">{kegTotals.emp}</span>
          </div>
          <div className="kpi">
            <span className="kpi__label">Net Kegs</span>
            <span className="kpi__val">{kegTotals.net > 0 ? `+${kegTotals.net}` : kegTotals.net}</span>
          </div>
        </div>

        {pubEntries.length === 0 ? (
          <p className="small muted">No pub/club stops in today&apos;s run yet.</p>
        ) : (
          <div className="col" style={{ gap: 8 }}>
            {pubEntries.map((e) => {
              const s = stopsById.get(e.stopId)
              return (
                <div key={e.entryId} className="kpi">
                  <div className="row row--between">
                    <strong>{s?.name ?? e.stopId}</strong>
                    <span className="pill pill--green">
                      {e.kegsDelivered} del / {e.kegsEmptyPickup} empty
                    </span>
                  </div>
                  <input
                    type="text"
                    className="input"
                    style={{ marginTop: 4 }}
                    placeholder="Keg customer flag (blank until BevChain data)"
                    value={e.kegCustomer}
                    onChange={(ev) => updateRunEntry(e.entryId, { kegCustomer: ev.target.value })}
                  />
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
