# BevChain Ops (Alpha / Beta)

Offline-first mobile PWA for Heavy Rigid (HR) delivery operations out of Eagle Farm Depot, South East Queensland.

**Live app:** https://timesnapx.github.io/bevchain-ops/

> **Alpha / Beta – not final product.** Built lean for cab testing on Android (Pixel) and desktop. All data stays locally on-device with JSON backup and CSV export.

## Modules
1. **Master Delivery List (1,240 SEQ stops)** — Eagle Farm Depot (`DEPOT-001`) as home base, Coles, Coles Liquorland (co-located), standalone Liquorland, First Choice, Vintage Cellars, and Metro Pubs/Clubs/Bars. List + Leaflet/OSM map (tiles cached by SW), search, filter, sort by depot or GPS distance, and one-tap Google Maps navigation.
2. **In-Field Coordinate Flagging** — Save your live GPS position as the corrected dock pin with a note; export flagged pins as CSV or JSON.
3. **GPS Geofence Auto-Arrival** — Adjustable geofence radius (default 150 m). Automatically logs **Arrival** on entering and **Departure** on exiting; driver manually taps **Start** (once dock is clear) and **Finished**, recording Dock Wait, Job Time, and On-Site Time.
4. **CHEP In / Out** — Log pallets off and on per drop; mismatches automatically flag **CHEP Docket Required** with customer, difference, timestamp, docket ref, and driver sign-off.
5. **Delivery Windows** — Editable windows per stop (Coles & Liquorlands pre-flagged strict), with warnings when approaching or past window end.
6. **HR Fatigue Management** — 5h 15m break schedule (default 5:00 AM start → 10:15 AM Break 1 → 3:30 PM Break 2), live countdown, 15-min pre-alert and due alert, break logging, and NHVR Standard Hours (solo) backstop checks (15m/5.5h, 30m/8h, 60m/11h, max 12h/24h). *Alpha aid only — verify against official NHVR rules and your work diary.*
7. **Metro Runs (Kegs)** — Keg delivery and empty-keg pickup counters for pubs/clubs.
8. **E-Run Sheets (Placeholder)** — Daily run builder with sequence ordering and total distance from Eagle Farm.
9. **Fleet & Day Summary** — Vehicle rego/odometer, pre-start checklist, daily KPIs, CSV exports, and full JSON Backup/Restore.

## Install on Pixel (Android Chrome)
Open https://timesnapx.github.io/bevchain-ops/ in Chrome and tap the **Install** button in the top bar (or Chrome **⋮ menu → Install app**).
