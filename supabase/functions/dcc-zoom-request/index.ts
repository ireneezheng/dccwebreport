// Dedicated public gateway. Keep disabled until the staging database is ready.
import { createHandler } from "./handler.mjs";
Deno.serve(createHandler({
  ENABLED: Deno.env.get("DCC_ZOOM_REQUESTS_ENABLED") || "false",
  ALLOWED_ORIGINS: Deno.env.get("DCC_LETTER_ALLOWED_ORIGINS") || "",
  SUPABASE_URL: Deno.env.get("SUPABASE_URL") || "",
  SERVICE_ROLE_KEY: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "",
  TURNSTILE_SECRET: Deno.env.get("DCC_TURNSTILE_SECRET") || "",
  RATE_PEPPER: Deno.env.get("DCC_LETTER_RATE_PEPPER") || ""
}));
