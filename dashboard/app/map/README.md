# dashboard/app/map/

The `/map` route.

`page.tsx` loads the live locations, builds the map pins (`getMapPins`, including the
unassigned sites) and per-location summaries (`getLocationSummaries`), and renders
[`MapView`](../components/MapView.tsx).

The selected pin comes from `?site=<id>`, for example `/map?site=central-library`; with
none, the first pin is selected. Clicking a pin selects it and shows its Location
Overview (best and worst zone, and Good / Fair / Poor counts, linking on to `/explore`).
