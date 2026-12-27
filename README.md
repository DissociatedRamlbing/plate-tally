# Plate Tally

Photo-based calorie and macro counter. One page (`index.html`), hosted on GitHub Pages, with
Supabase for sign-in and storage and a Supabase Edge Function that asks Claude to read each photo.

## Parts

- `index.html` – the whole app: screens, pickers, calculations.
- `supabase/functions/read-food/index.ts` – server function. Holds the Anthropic key and enforces
  the allow-list and the daily cap of 100 readings per person.
- `supabase/migrations/` – database tables and security rules, for reference.

## Setup that lives outside this repo

- Supabase project **Plate Tally** (`fshrvjskhmxaacswnjax`).
- Secret `ANTHROPIC_API_KEY` on that project (Edge Functions, Secrets).
- Table `pt_users`: the name list.

## Who can use it

There is no password. A person types their name; the app works only if that name is in `pt_users`.
A name is not a secret, so anyone who knows a listed name can open that person's log and use their
daily readings. The name list and the data tables cannot be read directly from the site: every read
and write goes through a database function that checks the name first, and each name is capped at
100 readings a day.

To add someone, add a row to `pt_users` with `name` in lower case and `display` as it should appear.
The older tables `entries`, `prefs`, `usage` and `allowed_emails` are left over from email sign-in
and are unused.

## Where numbers come from

Nutrition labels read from the photo; otherwise Claude's estimate.

Location is read only when the Restaurant button is tapped. Named places that serve food within 150 m
(OpenStreetMap) are shown as boxes: tap one, type a name under "Not listed", or leave them all to be
checked. The reader then looks the item up on that menu and uses published nutrition where it exists.
Take photo, Add photo and Add by name never read location.

Places: the app reads location quietly when it opens and before each reading. A spot can be saved under a name
(Home, Work, a second home) from the check screen; foods logged within 150 m of it carry that name, and a
restaurant looked up through the Restaurant button carries the restaurant's name. Saved spots (name and
coordinates) live in the user's settings; each food stores the place name only. The reader is told where the
user is and where each past food was eaten, so a home salad is not mistaken for a restaurant salad.

Restaurant lookup: the `near-food` function asks Google Places (New) Nearby Search with the `GOOGLE_PLACES_KEY`
secret. It stops at 200 lookups a day for everyone together and returns the running count; the app warns from
160 and falls back to the free OpenStreetMap servers when Google cannot be reached.

No connection: a new entry first checks that the server answers. If it does not, a photo or description is
kept on the phone (IndexedDB) and a food whose numbers are already known is kept in localStorage and counted in
the totals there. When the day's log next loads, or the next entry is started, the finished ones are sent and
the others are read oldest first, each through its normal check screen, with its original time, meal and place.
`sw.js` keeps a copy of the page so the app can open with no connection.
