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

Location is checked silently with every photo once permission is given. Restaurants within 150 m
come from OpenStreetMap (Overpass API), which receives your coordinates. The reader gets that list,
looks the item up at each of them on the web (one search per place, up to eight), and uses the
published nutrition of the place that fits. No restaurants nearby, or a failed check, means a plain reading.
