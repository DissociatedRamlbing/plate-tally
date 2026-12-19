// Plate Tally restaurant lookup.
// Takes a position from a user whose name is on the name list and asks Google Places which
// places that serve food are within 150 m. The Google key lives only here, as the
// GOOGLE_PLACES_KEY secret of this Supabase project. The position is passed on to Google and
// is not stored.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const DAILY_CAP = 200; // Google lookups per day, all users together (Pacific day)
const REACH = 150; // metres
const MAX_PLACES = 8;
const TYPES = ["restaurant", "cafe", "bar", "bakery", "fast_food_restaurant", "meal_takeaway",
  "ice_cream_shop", "coffee_shop", "sandwich_shop"];

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

function secretKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (keys && typeof keys.default === "string" && keys.default) return keys.default;
  } catch {
    // fall through to the legacy key
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

function metres(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const R = 6371000, r = (x: number) => x * Math.PI / 180;
  const s = Math.sin(r(bLat - aLat) / 2) ** 2 + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLon - aLon) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

async function ask(key: string, lat: number, lon: number, types: string[]) {
  return await fetch("https://places.googleapis.com/v1/places:searchNearby", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": "places.displayName,places.primaryType,places.location",
    },
    body: JSON.stringify({
      includedTypes: types,
      maxResultCount: 20,
      rankPreference: "DISTANCE",
      locationRestriction: { circle: { center: { latitude: lat, longitude: lon }, radius: REACH } },
    }),
  });
}

// Deployed with verify_jwt off. The gate is pt_bump_places: the database refuses it unless the
// name is on the name list, and only this function's server-side key may call it.
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { code: "method" });

  const key = Deno.env.get("GOOGLE_PLACES_KEY");
  if (!key) return reply(503, { code: "no_key" });

  let body: { name?: unknown; lat?: unknown; lon?: unknown };
  try {
    body = await req.json();
  } catch {
    return reply(400, { code: "invalid_request" });
  }
  const lat = Number(body.lat), lon = Number(body.lon);
  if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return reply(400, { code: "invalid_request" });

  const name = typeof body.name === "string" ? body.name.slice(0, 60) : "";
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, secretKey(), { auth: { persistSession: false } });
  const { data: used, error } = await admin.rpc("pt_bump_places", { p_name: name });
  if (error) return reply(403, { code: "not_allowed" });
  const count = typeof used === "number" ? used : 0;
  if (count > DAILY_CAP) return reply(429, { code: "cap", used: count, cap: DAILY_CAP });

  let r: Response;
  try {
    r = await ask(key, lat, lon, TYPES);
    // an unknown type name would fail the whole request: fall back to the three oldest ones
    if (r.status === 400) r = await ask(key, lat, lon, ["restaurant", "cafe", "bar"]);
  } catch (e) {
    console.error("google fetch failed", String(e));
    return reply(502, { code: "upstream_error", used: count, cap: DAILY_CAP });
  }
  if (!r.ok) {
    const text = (await r.text()).slice(0, 400);
    console.error("google places", r.status, text);
    // Google's own quota or billing limit
    if (r.status === 429) return reply(429, { code: "google_quota", used: count, cap: DAILY_CAP });
    if (r.status === 403) return reply(502, { code: "google_denied", used: count, cap: DAILY_CAP });
    return reply(502, { code: "upstream_error", used: count, cap: DAILY_CAP });
  }
  // deno-lint-ignore no-explicit-any
  const out: any = await r.json();
  // deno-lint-ignore no-explicit-any
  const places = (Array.isArray(out.places) ? out.places : []).map((p: any) => ({
    name: String(p?.displayName?.text ?? "").slice(0, 60),
    kind: String(p?.primaryType ?? "").replace(/_/g, " ").slice(0, 40),
    m: p?.location ? Math.round(metres(lat, lon, Number(p.location.latitude), Number(p.location.longitude))) : 0,
  // deno-lint-ignore no-explicit-any
  })).filter((p: any) => p.name && p.m <= REACH + 25).sort((a: any, b: any) => a.m - b.m).slice(0, MAX_PLACES);

  return reply(200, { places, used: count, cap: DAILY_CAP, source: "google" });
});
