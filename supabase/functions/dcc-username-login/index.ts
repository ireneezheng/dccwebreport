// Supabase Edge Function: dcc-username-login
// Deploy with --no-verify-jwt so a signed-out visitor can submit credentials.
// No new accounts are created here. Membership and password are verified server-side.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const url = Deno.env.get("SUPABASE_URL") || "";
const anon = Deno.env.get("SUPABASE_ANON_KEY") || "";
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const pepper = Deno.env.get("DCC_LOGIN_PEPPER") || service;
// Set ALLOWED_ORIGINS to include your future preview site's origin.
const allowedOrigins = (Deno.env.get("ALLOWED_ORIGINS") ||
  "https://ireneezheng.github.io,http://localhost:8000,http://127.0.0.1:8000")
  .split(",").map(s => s.trim()).filter(Boolean);
const serviceClient = createClient(url, service, {
  auth: { persistSession: false, autoRefreshToken: false }
});
// Authentication clients are created per request to prevent session crossover.

function cors(origin: string | null): Record<string,string> {
  return {
    "Access-Control-Allow-Origin": origin && allowedOrigins.includes(origin) ? origin : "",
    "Access-Control-Allow-Methods": "POST,OPTIONS",
    "Access-Control-Allow-Headers": "content-type, apikey, authorization, x-client-info",
    "Vary": "Origin",
    "Cache-Control": "no-store",
    "Content-Type": "application/json"
  };
}
function json(body: object, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(body), { status, headers: cors(origin) });
}
async function digest(text: string) {
  const bytes = new TextEncoder().encode(text);
  const arr = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...arr].map(n => n.toString(16).padStart(2,"0")).join("");
}
async function allow(bucket: string, limit: number) {
  const { data, error } = await serviceClient.rpc("dcc_login_rate_check", {
    supplied_hash: await digest(pepper + ":" + bucket),
    max_attempts: limit,
    window_seconds: 900
  });
  if (error) {
    // Fail closed if throttling cannot be checked.
    throw new Error("Rate limiter unavailable");
  }
  return data === true;
}
Deno.serve(async request => {
  const origin = request.headers.get("origin");
  if (origin && !allowedOrigins.includes(origin)) {
    return json({ error: "Origin not permitted" }, 403, origin);
  }
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors(origin) });
  }
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405, origin);
  try {
    const length = Number(request.headers.get("content-length") || 0);
    if (length > 1500) return json({ error: "Invalid request" }, 400, origin);
    const input = await request.text();
    if (input.length > 1500) return json({ error: "Invalid request" }, 400, origin);
    const body = JSON.parse(input);
    const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!/^[a-z][a-z0-9_.-]{2,23}$/.test(username) ||
        password.length < 8 || password.length > 128) {
      return json({ error: "Invalid username or password" }, 401, origin);
    }
    // Gateway-provided remote IP. Supabase Auth additionally rate limits password verification.
    const ip = (request.headers.get("cf-connecting-ip") ||
      request.headers.get("x-real-ip") ||
      request.headers.get("x-forwarded-for")?.split(",")[0] || "unknown").slice(0,80);
    if (!(await allow("ip:" + ip, 50)) ||
        !(await allow("user:" + username, 25)) ||
        !(await allow("pair:" + ip + ":" + username, 8))) {
      return json({ error: "Too many attempts. Try again later." }, 429, origin);
    }

    const { data: member, error: memberError } = await serviceClient
      .from("dcc_members").select("user_id").eq("username", username).maybeSingle();
    if (memberError) throw memberError;
    if (!member) {
      // Do not reveal whether the username exists.
      return json({ error: "Invalid username or password" }, 401, origin);
    }
    const { data: authUser, error: userError } = await serviceClient.auth.admin.getUserById(member.user_id);
    if (userError || !authUser?.user?.email) {
      return json({ error: "Invalid username or password" }, 401, origin);
    }
    // Isolate every login attempt: GoTrue clients hold mutable session state.
    const perRequestClient = createClient(url, anon, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { "X-Client-Info": "dcc-username-login" } }
    });
    const { data: signed, error: authError } = await perRequestClient.auth.signInWithPassword({
      email: authUser.user.email, password
    });
    if (authError || !signed?.session || signed.user?.id !== member.user_id) {
      return json({ error: "Invalid username or password" }, 401, origin);
    }
    const { access_token, refresh_token, expires_in, token_type } = signed.session;
    return json({ access_token, refresh_token, expires_in, token_type }, 200, origin);
  } catch (error) {
    console.error("DCC username sign-in error", error instanceof Error ? error.name : "unknown");
    return json({ error: "Login is temporarily unavailable" }, 503, origin);
  }
});
