import { createHandler } from "./handler.mjs";
Deno.serve(createHandler({
  ENABLED: Deno.env.get("DCC_SERVICE_REQUEST_ENABLED"),
  SUPABASE_URL: Deno.env.get("SUPABASE_URL"),
  SERVICE_ROLE_KEY: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
  TURNSTILE_SECRET: Deno.env.get("DCC_TURNSTILE_SECRET"),
  RATE_PEPPER: Deno.env.get("DCC_RATE_PEPPER"),
  ALLOWED_ORIGINS: Deno.env.get("DCC_ALLOWED_ORIGINS"),
}));
