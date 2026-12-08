# dashboard/app/explore/

The `/explore` route.

`page.tsx` loads the live locations, ranks each location's zones best first
(`getLocationRankings`), and renders [`ExploreView`](../components/ExploreView.tsx).

The selection comes from `?location=<name>&zone=<zone>`, for example
`/explore?location=Central%20Library&zone=Zone%20A`; with none, the first location's best
zone is selected. The left list shows every zone with rank, score and rating; the right
panel ([`ZoneDetails`](../components/ZoneDetails.tsx)) shows the selected zone's readings
and a history chart for the comfort score and each sensor.
