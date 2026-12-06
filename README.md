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
- Secret `ANTHROPIC_API_KEY` on that project (Edge Functions → Secrets).
- Authentication → URL Configuration → Site URL set to the GitHub Pages address of this repo.
- Table `allowed_emails`: the emails allowed to sign in.

## Who can use it

Only emails listed in `allowed_emails`. Anyone else is refused at sign-up, and every table is
readable and writable only by its own signed-in, allowed user.

## Where numbers come from

Nutrition labels read from the photo; otherwise Claude's estimate.

Location is checked silently with every photo once permission is given. Restaurants within 150 m
come from OpenStreetMap (Overpass API), which receives your coordinates. The reader gets that list,
looks the item up at each of them on the web (one search per place, up to eight), and uses the
published nutrition of the place that fits. No restaurants nearby, or a failed check, means a plain reading.
