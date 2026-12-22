# Voi fleet map

Interactive map of the Copenhagen e-bike fleet, built from the Voi rider API.

- **Recorded replay** (default, no token): 4 snapshots taken on 2026-10-14 (06:56:14Z → 07:01:15Z) from `GET /edge/map/vehicles/12`, 1,925 tracks / 1,914 spots in the last snapshot. Group sizes and batteries are the values the map feed returns (battery in 10% buckets, group sizes rounded to 2/5/10/20). Markers are linked between snapshots by distance (the map feed sends no IDs).
- **Zone rules**: the 64 operational areas of zone 12 from `GET /v1/rides/zones/12/areas` (snapshot 2026-12-22): 1 Ops Zone, 1 slow zone (SSZ, 15 km/h e-bike), 1 no-ride zone (NRZ "Outside OPS Zone", start allowed, end/through not allowed), 61 no-parking areas. The 10,043 parking-spot features are omitted to keep the page light.
- **Live mode** (opt-in, **your own token**): paste your `X-Access-Token` in the page. It calls `GET /v2/rides/vehicles?zone_id=12&include_suggestion=false&user_location=…` (the whole zone, one entry per vehicle: short ID, UUID, exact position, exact battery %, lock state) and `GET /v1/rides/zones/12/areas`. Each poll adds a snapshot; `auto 60 s` keeps polling while the tab is visible.

No account or token of the author is embedded in this folder and the recorded replay never calls Voi. The token is kept only in the page's memory (not in localStorage, not in the URL), and is cleared from the input after a successful load.

## Running locally / using the token

Voi's API does not send CORS headers to `gianlucabassani.com`, so a browser on GitHub Pages cannot call `api.voiapp.io` directly. `fleet_map.py` is a tiny local pass-through proxy:

```sh
python3 fleet_map.py          # http://127.0.0.1:8799
```

Open <http://127.0.0.1:8799> (or leave the published page open with the helper running — the page tries `http://localhost:8799/api/...` automatically). Paste your own `X-Access-Token`, zone defaults to `12`, click **Load**. The helper forwards the header to `api.voiapp.io` for that request only; it never stores/logs it. Set `VOI_INTIGRITI=1` to add the bug-bounty header for program traffic.

Options: `HOST` (default `127.0.0.1`), `PORT` (default `8799`).

## Files

| File | What it is |
|---|---|
| `index.html`, `style.css`, `app.js` | the page (no build step) |
| `vendor/leaflet.*`, `vendor/images/` | Leaflet 1.9.4, self-hosted so the site's CSP does not block it |
| `fleet.json` | recorded replay dataset (`times` + `tracks` with `[lat, lng, battery, groupSize]` per snapshot) |
| `zones.json` | 64 zone/no-parking features with the rule properties returned by `/v1/rides/zones/12/areas` |
| `fleet_map.py` | local static server + `/api/...` pass-through proxy (Python stdlib only) |

## Features

- Recorded replay slider / play, and live polling with a growing timeline.
- Search by short ID (live) or track number (recorded), deep link `#<id>`.
- Zone overlay: Ops Zone, slow zone, no-ride zone (red), toggled no-parking areas (purple); each selected vehicle shows its zone and options.
- Battery histogram, filters (≤30%, moved ≥15 m, single/groups in recorded mode, no-ride zone once zones load), nearest vehicle, selected-vehicle panel with battery bar, exact facts, trail and GeoJSON export of the current snapshot.
- Live view shows short ID, UUID, lock state/type, category, exact battery % and zone per vehicle.
