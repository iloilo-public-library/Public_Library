import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Page } from "@playwright/test";

const TEST_PREFIX_REGEX =
  /^(smoke|productmanageragent|securityagent|systemsdesignagent|integrationagent|dbaagent|uiuxagent|researchagent)-/i;

const KNOWN_AGENT_PREFIXES = [
  "smoke-",
  "productmanageragent-",
  "securityagent-",
  "systemsdesignagent-",
  "integrationagent-",
  "dbaagent-",
  "uiuxagent-",
  "researchagent-",
];

let envLoaded = false;

function loadEnvLocal(): void {
  if (envLoaded) return;
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;

  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
  envLoaded = true;
}

export function assertDevEnv(): void {
  loadEnvLocal();
  if (process.env.APP_ENV !== "development") {
    throw new Error(
      `Refusing to run E2E helpers: APP_ENV must be 'development' (got '${process.env.APP_ENV ?? ""}').`
    );
  }
}

export function getSupabaseAdmin(): SupabaseClient {
  assertDevEnv();
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;

  if (!url || !key) {
    throw new Error(
      "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY / SUPABASE_SECRET_KEY in .env.local"
    );
  }

  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export interface SeedPatronOverrides {
  username?: string;
  password?: string;
  firstname?: string;
  lastname?: string;
  email_display?: string;
  role?: "user" | "librarian" | "admin";
  is_active?: boolean;
  is_approved?: boolean;
  phone_number?: string;
}

export async function seedPatron(
  prefix: string,
  overrides: SeedPatronOverrides = {}
) {
  const supabase = getSupabaseAdmin();
  const suffix = Date.now().toString(36).slice(-5);
  const username = (overrides.username ?? `${prefix}patron-${suffix}`).slice(
    0,
    60
  );
  const plainPassword = overrides.password ?? "TestPass123!";
  const hashedPassword = await bcrypt.hash(plainPassword, 10);

  const { data, error } = await supabase
    .from("users")
    .insert({
      username,
      password: hashedPassword,
      firstname: overrides.firstname ?? `${prefix}First`,
      lastname: overrides.lastname ?? `${prefix}Last`,
      email_display: overrides.email_display ?? `${username}@example.test`,
      role: overrides.role ?? "user",
      is_active: overrides.is_active ?? true,
      is_approved: overrides.is_approved ?? true,
      phone_number: overrides.phone_number ?? "09170000000",
    })
    .select("*")
    .single();

  if (error) {
    throw new Error(`seedPatron failed: ${error.message}`);
  }

  return { user: data, password: plainPassword };
}

export interface SeedBookOverrides {
  title?: string;
  author?: string;
  isbn?: string;
  call_number?: string;
  catalog_code?: string;
  category?: string;
  volumes?: number;
  available_copies?: number;
  damaged_copies?: number;
  destroyed_copies?: number;
  lost_copies?: number;
  shelf_location?: string;
  accession_prefix?: string;
  is_borrowable?: boolean;
}

export async function seedBook(
  prefix: string,
  overrides: SeedBookOverrides = {}
) {
  const supabase = getSupabaseAdmin();
  const suffix = Date.now().toString(36).slice(-5);
  const uniqueTag = `${prefix}${suffix}`;

  const { data, error } = await supabase.rpc("create_book_with_copies", {
    p_title: overrides.title ?? `${prefix}Book ${suffix}`,
    p_author: overrides.author ?? `${prefix}Author`,
    p_isbn: overrides.isbn ?? `${uniqueTag}-isbn`,
    p_call_number: overrides.call_number ?? `${prefix}CN-${suffix}`,
    p_catalog_code: overrides.catalog_code ?? `${prefix}CAT-${suffix}`,
    p_category: overrides.category ?? "General",
    p_volumes: overrides.volumes ?? 2,
    p_available_copies: overrides.available_copies ?? overrides.volumes ?? 2,
    p_damaged_copies: overrides.damaged_copies ?? 0,
    p_destroyed_copies: overrides.destroyed_copies ?? 0,
    p_lost_copies: overrides.lost_copies ?? 0,
    p_shelf_location: overrides.shelf_location ?? "Shelf A1",
    p_accession_prefix: overrides.accession_prefix ?? `${prefix}ACC-${suffix}`,
    p_is_borrowable: overrides.is_borrowable ?? true,
  });

  if (error) {
    throw new Error(`seedBook failed: ${error.message}`);
  }

  const bookId = (data as { book_id?: number; id?: number })?.book_id ??
    (data as { id?: number })?.id;

  const { data: copies, error: copiesErr } = await supabase
    .from("book_copies")
    .select("*")
    .eq("book_id", bookId)
    .order("copy_number", { ascending: true });

  if (copiesErr) {
    throw new Error(`seedBook copies fetch failed: ${copiesErr.message}`);
  }

  return {
    bookId: Number(bookId),
    rpcResult: data,
    copies: copies ?? [],
  };
}

export async function loginAs(
  page: Page,
  creds: { username: string; password: string }
): Promise<void> {
  const response = await page.request.post("/api/auth/login", {
    data: {
      username: creds.username,
      password: creds.password,
    },
  });

  if (!response.ok()) {
    const body = await response.text();
    throw new Error(
      `loginAs failed (${response.status()}): ${body.slice(0, 300)}`
    );
  }
}

export async function cleanupByPrefix(prefix: string): Promise<void> {
  assertDevEnv();
  if (!prefix || !TEST_PREFIX_REGEX.test(prefix)) {
    throw new Error(
      `Refusing cleanupByPrefix: '${prefix}' does not match an allowed test prefix.`
    );
  }

  const supabase = getSupabaseAdmin();
  const likePattern = `${prefix}%`;

  // 1. Find prefixed users, cards, and books
  const [{ data: users }, { data: cardsByName }, { data: books }] =
    await Promise.all([
      supabase.from("users").select("id").ilike("username", likePattern),
      supabase
        .from("library_cards")
        .select("id")
        .or(
          `card_number.ilike.${likePattern},firstname.ilike.${likePattern},lastname.ilike.${likePattern}`
        ),
      supabase.from("books").select("id").ilike("title", likePattern),
    ]);

  const userIds = (users ?? []).map((u) => u.id);
  const bookIds = (books ?? []).map((b) => b.id);

  let cardIds = (cardsByName ?? []).map((c) => c.id);
  if (userIds.length > 0) {
    const { data: userCards } = await supabase
      .from("library_cards")
      .select("id")
      .in("user_id", userIds);
    for (const c of userCards ?? []) {
      if (!cardIds.includes(c.id)) cardIds.push(c.id);
    }
  }

  // 2. Find book_returns for those cards
  let returnIds: number[] = [];
  if (cardIds.length > 0) {
    const { data: returns } = await supabase
      .from("book_returns")
      .select("id")
      .in("card_id", cardIds);
    returnIds = (returns ?? []).map((r) => r.id);
  }

  // 3. Delete in strict FK-safe order (never truncating)
  if (returnIds.length > 0) {
    await supabase
      .from("book_return_items")
      .delete()
      .in("return_id", returnIds);
  }
  if (bookIds.length > 0) {
    await supabase.from("book_return_items").delete().in("book_id", bookIds);
  }

  if (cardIds.length > 0) {
    await supabase.from("fine_payments").delete().in("card_id", cardIds);
    await supabase.from("book_returns").delete().in("card_id", cardIds);
    await supabase.from("library_card_books").delete().in("card_id", cardIds);
    await supabase.from("library_cards").delete().in("id", cardIds);
  }

  if (bookIds.length > 0) {
    await supabase.from("library_card_books").delete().in("book_id", bookIds);
    await supabase.from("book_copies").delete().in("book_id", bookIds);
    await supabase.from("book_inventory").delete().in("book_id", bookIds);
    await supabase.from("books").delete().in("id", bookIds);
  }

  if (userIds.length > 0) {
    await supabase.from("fine_payments").delete().in("user_id", userIds);
    await supabase.from("users").delete().in("id", userIds);
  }
}

export async function cleanupAll(): Promise<void> {
  assertDevEnv();
  for (const prefix of KNOWN_AGENT_PREFIXES) {
    await cleanupByPrefix(prefix);
  }
}

export async function getBaselineCounts(): Promise<{
  users: number;
  books: number;
  library_cards: number;
}> {
  const supabase = getSupabaseAdmin();
  const [usersRes, booksRes, cardsRes] = await Promise.all([
    supabase.from("users").select("id", { count: "exact", head: true }),
    supabase.from("books").select("id", { count: "exact", head: true }),
    supabase
      .from("library_cards")
      .select("id", { count: "exact", head: true }),
  ]);

  if (usersRes.error) throw new Error(usersRes.error.message);
  if (booksRes.error) throw new Error(booksRes.error.message);
  if (cardsRes.error) throw new Error(cardsRes.error.message);

  return {
    users: usersRes.count ?? 0,
    books: booksRes.count ?? 0,
    library_cards: cardsRes.count ?? 0,
  };
}
