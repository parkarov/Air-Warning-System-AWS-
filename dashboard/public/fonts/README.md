# dashboard/public/fonts/

`SedanSC-Regular.ttf`: the Sedan SC typeface used for the site title.

The app does not load this file. It gets Sedan SC from Google Fonts through
`next/font/google` in `app/layout.tsx` (exposed as the `font-sedan` utility). The file is
kept as a local copy; to use it instead, switch to `next/font/local` with this path.
