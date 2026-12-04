import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createMysqlSupabaseAdapter } from "@/lib/db/mysql-adapter";

export type ActiveDbDriver = "supabase" | "mysql";

export function getActiveDbDriver(): ActiveDbDriver {
  const raw = process.env.DB_DRIVER?.trim().toLowerCase();
  if (!raw || raw === "supabase") return "supabase";
  if (raw === "mysql") return "mysql";
  throw new Error(
    "DB_DRIVER must be 'supabase' or 'mysql'."
  );
}

function isMysqlEnvConfigured(): boolean {
  return Boolean(
    process.env.DB_HOST?.trim() &&
      process.env.DB_USER?.trim() &&
      process.env.DB_NAME?.trim() &&
      process.env.DB_PASSWORD !== undefined
  );
}

function getSupabaseUrl(): string {
  return process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
}

export function getSupabaseSecretKey(): string {
  if (getActiveDbDriver() === "mysql") {
    return isMysqlEnvConfigured() ? "mysql-active" : "";
  }
  const key =
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "";
  if (!key || key.startsWith("REPLACE_")) return "";
  return key;
}

function getSupabasePublishableKey(): string {
  return (
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ""
  );
}

/**
 * Server-only database client. Uses MySQL adapter when DB_DRIVER=mysql,
 * otherwise uses SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) / publishable key.
 */
export function createSupabaseServerClient(useSecret = true): SupabaseClient {
  if (getActiveDbDriver() === "mysql") {
    return createMysqlSupabaseAdapter();
  }

  const url = getSupabaseUrl();
  if (!url) {
    throw new Error("SUPABASE_URL is not configured in environment variables.");
  }

  let key: string;
  if (useSecret) {
    const secret = getSupabaseSecretKey();
    if (!secret) {
      throw new Error(
        "SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) is required when useSecret is true."
      );
    }
    key = secret;
  } else {
    key = getSupabasePublishableKey();
    if (!key) {
      throw new Error("Supabase API key is missing in environment variables.");
    }
  }

  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export function isSupabaseConfigured(): boolean {
  if (getActiveDbDriver() === "mysql") {
    return isMysqlEnvConfigured();
  }
  return Boolean(getSupabaseUrl() && (getSupabaseSecretKey() || getSupabasePublishableKey()));
}
