# dashboard/app/

Next.js App Router root.

| Path | Purpose |
| --- | --- |
| `layout.tsx` | Root layout on every page: background image, header ("Air Warning System / 1st Imperial Shrimp Regiment"), the Home / Map / Explore nav bar, and the fonts (Geist, Open Sans and Sedan SC via `next/font/google`). |
| `page.tsx` | `/`: Best and Worst ranking lists and the campus map. |
| `globals.css` | Tailwind import, theme variables, the `font-sedan` / `font-opensans` utilities and the glass/texture background classes. |
| [`map/`](map/) | `/map` route. |
| [`explore/`](explore/) | `/explore` route. |
| [`components/`](components/) | Shared UI components. |
| [`data/`](data/) | Data fetching and ranking logic. |

## Page pattern

Each route's `page.tsx` is a server component that:

1. wraps its content in `<Suspense fallback={<Loading />}>`, because live data is fetched
   at request time and streams in;
2. awaits `getLocations()` from `data/sensors.ts` and shapes it with a function from
   `data/rankings.ts`;
3. hands the result to a component. Views whose selection lives in the URL have a
   `...FromParams` wrapper (which calls `useSearchParams`) inside a second `Suspense`.

This folder's `README.md` files are not routes: only `page.tsx` and other special files are.
