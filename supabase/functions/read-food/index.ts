// Plate Tally photo reader.
// Takes the app's prompt and up to six photos from a user whose name is on the name list,
// asks Claude to read them, and returns Claude's reply. The Anthropic key lives
// only here, as the ANTHROPIC_API_KEY secret of this Supabase project.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const MODEL = "claude-sonnet-5-5";
const DAILY_CAP = 100; // readings per person per day (UTC)
const MAX_PROMPT = 30000; // characters
const MAX_IMAGE = 7_000_000; // base64 characters, about 5 MB
const TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const MAX_PLACES = 8; // nearby restaurants looked up per reading

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// The project's server-side key: the new secret key when present, the legacy service key otherwise.
function secretKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (keys && typeof keys.default === "string" && keys.default) return keys.default;
  } catch {
    // fall through to the legacy key
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

// Deployed with verify_jwt off. The gate is pt_bump below: the database refuses it unless the
// name is on the name list, and only this function's server-side key may call it.
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { code: "method" });

  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) return reply(503, { code: "no_key" });

  let body: { name?: unknown; prompt?: unknown; images?: unknown; search?: unknown };
  try {
    body = await req.json();
  } catch {
    return reply(400, { code: "invalid_request" });
  }

  // Who is asking? Counting the reading fails unless the name is on the list.
  const name = typeof body.name === "string" ? body.name.slice(0, 60) : "";
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, secretKey(), { auth: { persistSession: false } });
  const { data: used, error } = await admin.rpc("pt_bump", { p_name: name });
  if (error) return reply(403, { code: "not_allowed" });
  if (typeof used === "number" && used > DAILY_CAP) return reply(429, { code: "daily_cap", cap: DAILY_CAP });

  const prompt = typeof body.prompt === "string" ? body.prompt : "";
  if (!prompt || prompt.length > MAX_PROMPT) return reply(400, { code: "invalid_request" });

  const images = (Array.isArray(body.images) ? body.images : []).slice(0, 6); // six for a recipe's ingredients, three otherwise (the app decides)
  const content: unknown[] = [];
  for (const im of images) {
    const type = im && typeof im.media_type === "string" ? im.media_type : "";
    const data = im && typeof im.data === "string" ? im.data : "";
    if (!TYPES.includes(type) || !data || data.length > MAX_IMAGE) return reply(400, { code: "image_rejected" });
    content.push({ type: "image", source: { type: "base64", media_type: type, data } });
  }
  content.push({ type: "text", text: prompt });

  const payload: Record<string, unknown> = {
    model: MODEL,
    max_tokens: 6000, // a food with several ingredients and two questions needs well over 2000
    messages: [{ role: "user", content }],
  };
  // Restaurants within 150 m of the user: one web search per place, so Claude can look the item up at each.
  const places = Math.min(MAX_PLACES, Math.max(0, Math.floor(Number(body.search) || 0)));
  if (places > 0) payload.tools = [{ type: "web_search_20250305", name: "web_search", max_uses: places }];

  const messages = payload.messages as unknown[];
  // deno-lint-ignore no-explicit-any
  let out: any = null;
  let searched = false;
  // What was searched for, kept in this function's log so a reading can be checked afterwards.
  const queries: string[] = [];
  // Pages the web search really returned, so the app can show a source link it did not have to trust Claude for.
  const urls: string[] = [];
  // A long run of searches can pause; hand the partial turn back and let Claude finish.
  for (let round = 0; round < 4; round++) {
    let r: Response;
    try {
      r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (e) {
      console.error("anthropic fetch failed", String(e));
      return reply(502, { code: "upstream_error" });
    }
    if (!r.ok) {
      console.error("anthropic", r.status, (await r.text()).slice(0, 500));
      return reply(502, { code: r.status === 429 || r.status === 529 ? "busy" : "upstream_error" });
    }
    out = await r.json();
    if (Array.isArray(out.content) && out.content.some((b: { type: string }) => b.type === "server_tool_use")) searched = true;
    // deno-lint-ignore no-explicit-any
    for (const b of (Array.isArray(out.content) ? out.content : []) as any[]) {
      if (b.type !== "web_search_tool_result" || !Array.isArray(b.content)) continue;
      for (const hit of b.content) {
        if (hit && typeof hit.url === "string" && /^https:\/\//.test(hit.url) && urls.length < 60 && !urls.includes(hit.url)) urls.push(hit.url);
      }
    }
    // deno-lint-ignore no-explicit-any
    for (const b of (Array.isArray(out.content) ? out.content : []) as any[]) {
      if (b.type === "server_tool_use" && b.input && typeof b.input.query === "string") queries.push(b.input.query.slice(0, 120));
    }
    if (out.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: out.content });
  }

  const blocks: { type: string; text?: string }[] = Array.isArray(out.content) ? out.content : [];
  // With a web search, the answer is the text that follows the last search result.
  let from = 0;
  blocks.forEach((b, i) => {
    if (b.type === "web_search_tool_result") from = i + 1;
  });
  const text = blocks.slice(from).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
  if (out.stop_reason === "refusal") return reply(422, { code: "refused" });
  // A reply cut off part-way is not usable JSON: say so plainly instead of handing back half an answer.
  if (out.stop_reason === "max_tokens") {
    console.error("reply cut off at max_tokens, chars:", text.length);
    return reply(502, { code: "too_long" });
  }
  if (!text.trim()) return reply(502, { code: "empty_completion" });
  // The start of the answer is logged too, so a reading that was never saved can still be checked.
  console.log("reading", JSON.stringify({ name, photos: images.length, allowed: places, searched, queries, pages: urls.length, reply: text.slice(0, 700) }));
  return reply(200, { text, searched, urls });
});
