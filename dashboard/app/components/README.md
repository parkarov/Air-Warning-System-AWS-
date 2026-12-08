# dashboard/app/components/

UI components. All are server components unless marked **client**.

## Layout and shared

| Component | Purpose |
| --- | --- |
| `Bar` | The grey gradient strip used for the header, section titles and footer. |
| `Button` | Nav button; renders a `next/link` when given `href`, otherwise a `<button>`. |
| `Loading` | "Loading sensor data…" fallback while live data streams in. |
| `ComfortLabel` | A zone's rating as a coloured word: Good (green), Fair (orange), Poor (red). |

## Home page

| Component | Purpose |
| --- | --- |
| `RankingList` | Ranked zone cards with location, score and rating; used for Best and Worst. |
| `CampusMap` | `public/campus-map.png` scaled to cover its box, with pins positioned in % so they stay on their buildings. Pins are links (`linkTo`) or buttons (`onSelect`). |

## Map page

| Component | Purpose |
| --- | --- |
| `MapView` (**client**) | The map plus the selected pin's overview. `MapViewFromParams` reads `?site=`. |
| `LocationOverview` | Description, best and worst zone (linking to `/explore`) and Good/Fair/Poor counts for one location, or a "no sensors yet" card for unassigned sites. |

## Explore page

| Component | Purpose |
| --- | --- |
| `ExploreView` (**client**) | Zone list and details side by side. `ExploreViewFromParams` reads `?location=` and `?zone=`. |
| `ZoneList` | Every zone, grouped by location, with rank, score and rating; clicking selects it. |
| `ZoneDetails` | The selected zone's score, last-update time and one `SensorChart` per field. |
| `SensorChart` | A sensor's current value and an SVG line chart of its history, with times shown in Bangkok time. |

Dates and times use a fixed locale (`en-GB`) and time zone (`Asia/Bangkok`) so the server
and browser render the same text.
