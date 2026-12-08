# dashboard/public/

Static files, served from the site root (`public/bg.png` → `/bg.png`). Anything here,
including this README, is publicly downloadable.

| File | Used by |
| --- | --- |
| `bg.png` | Page background (`app/layout.tsx`). |
| `LogoTemp.png` | Browser tab icon (`metadata.icons` in `app/layout.tsx`). |
| `campus-map.png` | The campus map (`app/components/CampusMap.tsx`), 1412 × 769. Pin positions in `app/data/sensors.ts` are percentages of this image, so update them if the image changes. |
| `Map.png` | Source of `campus-map.png` (with its shadow border). Not referenced by the app. |
| `Icon.svg`, `Icon(1).svg`, `Icon(2).svg` | Not referenced by the app. |
| [`fonts/`](fonts/) | Font files. |
