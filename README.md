# Sri Gnana Peetam

Small pages for Sri Gnana Peetam, served by GitHub Pages from this repo.

| Page | What it is |
|---|---|
| `index.html` | Home: a list of the pages |
| `puri-trip.html` | Puri yatra, 23 to 26 Jan 2027: the day's places, roll call and people |

## Puri yatra: one private Sheet behind a PIN

Everything the page shows comes from a private Google Sheet. No names or
counts are kept in this repo.

- The Sheet's own Apps Script (`PuriTripAppScript.gs`) is the only way in.
- The group's PIN opens the page view only.
- The editing PIN opens it for ticking attendance and places, resetting the
  roll call and renaming it. The script makes those changes in the Sheet.
- Both PINs live in the script's properties (`PIN`, `ADMIN_PIN`), never here.

Setup steps are at the top of `PuriTripAppScript.gs`. Once the script is
deployed as a web app, put its URL in `SCRIPT_URL` in `puri-trip.html`.

## Adding a page

Add a standalone `.html` file at the top level and a card for it in
`index.html`. No build step.
