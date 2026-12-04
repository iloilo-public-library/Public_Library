import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import {
  registerUserAccountService,
  verifyAdminStepUpFromRequest,
} from "../../src/services/auth.service.ts";
import { getMemberValidIdPath } from "../../src/repositories/member.ts";
import { mutateAdminProfile } from "../../src/repositories/admin-profile.ts";
import { queryAccountsByRole } from "../../src/repositories/users.ts";
import {
  cleanupExpiredQrTokens,
  consumeConfirmedQrToken,
} from "../../src/lib/auth/qr.ts";
import { uploadFileToDropboxFolder } from "../../src/lib/storage/index.ts";
import { clearRateLimitMemory } from "../../src/lib/auth/rate-limit.ts";

const TEST_SECRET = "bugfix-security-auth-test-secret-0123456789abcdef";
const PASSWORD = "StrongPassword@123";
const PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 4);
const PIN = "654321";
const PIN_HASH = bcrypt.hashSync(PIN, 4);

function createMockDb(overrides = {}) {
  const db = {
    users: structuredClone(overrides.users ?? []),
    account_requests: structuredClone(overrides.account_requests ?? []),
    login_sessions: structuredClone(overrides.login_sessions ?? []),
    qr_login_tokens: structuredClone(overrides.qr_login_tokens ?? []),
    library_cards: structuredClone(overrides.library_cards ?? []),
    system_settings: structuredClone(
      overrides.system_settings ?? [
        {
          id: 1,
          maintenance_enabled: false,
          maintenance_message: "",
          bypass_role: "admin",
          lockdown_enabled: false,
        },
      ]
    ),
    audit_logs: [],
    error_logs: [],
    auth_rate_limits: [],
  };

  const selectColumnsByTable = [];

  function makeQuery(tableName) {
    const state = {
      table: tableName,
      op: "select",
      selectCols: "*",
      filters: [],
      payload: null,
      limitCount: null,
      singleMode: null,
    };

    function matchesFilters(row) {
      return state.filters.every((f) => {
        const val = row[f.col];
        if (f.type === "eq") return val === f.val;
        if (f.type === "neq") return val !== f.val;
        if (f.type === "in") return Array.isArray(f.val) && f.val.includes(val);
        if (f.type === "is") return f.val === null ? val === null || val === undefined : val === f.val;
        if (f.type === "lt") {
          if (val === null || val === undefined) return false;
          return String(val) < String(f.val);
        }
        return true;
      });
    }

    function projectRow(row) {
      if (!state.selectCols || state.selectCols === "*") {
        return structuredClone(row);
      }
      const cols = state.selectCols
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);
      const out = {};
      for (const col of cols) {
        if (col in row) out[col] = structuredClone(row[col]);
      }
      return out;
    }

    function execute() {
      const table = db[state.table] ?? (db[state.table] = []);

      if (state.op === "insert") {
        const rows = Array.isArray(state.payload) ? state.payload : [state.payload];
        const inserted = rows.map((r) => {
          const nextId =
            r.id ?? table.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
          const copy = { id: nextId, logout_at: null, ...structuredClone(r) };
          table.push(copy);
          return copy;
        });
        const data = state.singleMode ? inserted[0] ?? null : inserted;
        return { data, error: null };
      }

      if (state.op === "update") {
        const updated = [];
        for (const row of table) {
          if (matchesFilters(row)) {
            Object.assign(row, structuredClone(state.payload));
            updated.push(row);
          }
        }
        return { data: updated, error: null };
      }

      if (state.op === "delete") {
        const kept = [];
        const removed = [];
        for (const row of table) {
          if (matchesFilters(row)) removed.push(row);
          else kept.push(row);
        }
        db[state.table] = kept;
        return { data: removed.map(projectRow), error: null };
      }

      let rows = table.filter(matchesFilters);
      if (state.limitCount !== null) rows = rows.slice(0, state.limitCount);
      const projected = rows.map(projectRow);

      if (state.singleMode === "maybeSingle") {
        return { data: projected[0] ?? null, error: null };
      }
      if (state.singleMode === "single") {
        if (!projected[0]) return { data: null, error: { code: "PGRST116", message: "Not found" } };
        return { data: projected[0], error: null };
      }
      return { data: projected, error: null };
    }

    const builder = {
      select(cols = "*") {
        state.selectCols = cols;
        selectColumnsByTable.push({ table: state.table, cols });
        return builder;
      },
      insert(payload) {
        state.op = "insert";
        state.payload = payload;
        return builder;
      },
      update(payload) {
        state.op = "update";
        state.payload = payload;
        return builder;
      },
      delete() {
        state.op = "delete";
        return builder;
      },
      eq(col, val) {
        state.filters.push({ type: "eq", col, val });
        return builder;
      },
      neq(col, val) {
        state.filters.push({ type: "neq", col, val });
        return builder;
      },
      in(col, val) {
        state.filters.push({ type: "in", col, val });
        return builder;
      },
      is(col, val) {
        state.filters.push({ type: "is", col, val });
        return builder;
      },
      lt(col, val) {
        state.filters.push({ type: "lt", col, val });
        return builder;
      },
      order() {
        return builder;
      },
      limit(n) {
        state.limitCount = n;
        return builder;
      },
      single() {
        state.singleMode = "single";
        return Promise.resolve(execute());
      },
      maybeSingle() {
        state.singleMode = "maybeSingle";
        return Promise.resolve(execute());
      },
      then(resolve, reject) {
        return Promise.resolve(execute()).then(resolve, reject);
      },
    };
    return builder;
  }

  return {
    db,
    selectColumnsByTable,
    supabase: {
      from(table) {
        return makeQuery(table);
      },
    },
  };
}

function makeAdminUser(overrides = {}) {
  return {
    id: 1,
    username: "admin@iloilolibrary.gov.ph",
    email_display: "admin@iloilolibrary.gov.ph",
    firstname: "Alice",
    lastname: "Admin",
    role: "admin",
    password: PASSWORD_HASH,
    pin_code: PIN_HASH,
    pin_set_at: new Date().toISOString(),
    otp_enabled: true,
    pin_enabled: true,
    is_active: true,
    is_approved: true,
    is_locked: false,
    failed_attempts: 0,
    lock_until: null,
    status: "active",
    last_seen: new Date().toISOString(),
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

function makeMemberUser(overrides = {}) {
  return {
    id: 101,
    username: "member@example.com",
    email_display: "member@example.com",
    firstname: "Maya",
    lastname: "Member",
    role: "user",
    password: PASSWORD_HASH,
    otp_enabled: false,
    pin_enabled: true,
    is_active: true,
    is_approved: true,
    is_locked: false,
    failed_attempts: 0,
    lock_until: null,
    status: "active",
    last_seen: new Date().toISOString(),
    created_at: new Date().toISOString(),
    valid_id_path: "/Iloilo_Public_Library_Uploads/valid_ids/member_valid.png",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// BUG-01: Arbitrary Dropbox read via valid_id_name + unpinned download path
// ---------------------------------------------------------------------------

test("BUG-01a: registerUserAccountService never stores client valid_id_name as a Dropbox path", async () => {
  clearRateLimitMemory();
  const prevSecret = process.env.SECRET_KEY;
  process.env.SECRET_KEY = TEST_SECRET;
  try {
    const { supabase, db } = createMockDb();
    await registerUserAccountService(
      supabase,
      {
        email: "attacker@example.com",
        password: PASSWORD,
        firstname: "Eve",
        lastname: "Attacker",
        privacy_consent: true,
        valid_id_name: "/Iloilo_Public_Library_Backups/secret-backup.json",
      },
      null,
      "198.51.100.10"
    );

    const created = db.users.find((u) => u.email_display === "attacker@example.com");
    assert.ok(created, "User should be created");
    assert.equal(
      created.valid_id_path,
      null,
      "Client-supplied valid_id_name must not be stored as valid_id_path"
    );
  } finally {
    clearRateLimitMemory();
    if (prevSecret === undefined) delete process.env.SECRET_KEY;
    else process.env.SECRET_KEY = prevSecret;
  }
});

test("BUG-01b: getMemberValidIdPath rejects Dropbox paths outside valid-ids folder or with traversal", async () => {
  clearRateLimitMemory();
  const session = {
    userId: 101,
    email: "member@example.com",
    role: "user",
    sessionToken: "tok-member-101",
  };

  const badPaths = [
    "/Iloilo_Public_Library_Backups/2026-01-01.json",
    "/Iloilo_Public_Library_Uploads/valid_ids/../events/banner.jpg",
    "/Iloilo_Public_Library_Uploads/valid_ids_evil/file.jpg",
    "../../Iloilo_Public_Library_Backups/dump.json",
  ];

  for (const badPath of badPaths) {
    const { supabase } = createMockDb({
      users: [makeMemberUser({ valid_id_path: badPath })],
      login_sessions: [{ id: 1, user_id: 101, session_token: "tok-member-101", logout_at: null }],
    });

    await assert.rejects(
      () => getMemberValidIdPath(supabase, session, "198.51.100.11"),
      (err) => err && (err.status === 400 || err.status === 403),
      `Expected 400/403 rejection for unpinned path: ${badPath}`
    );
  }

  // Valid pinned path still succeeds
  {
    const { supabase } = createMockDb({
      users: [
        makeMemberUser({
          valid_id_path: "/Iloilo_Public_Library_Uploads/valid_ids/abcdef123456.jpg",
        }),
      ],
      login_sessions: [{ id: 1, user_id: 101, session_token: "tok-member-101", logout_at: null }],
    });
    const res = await getMemberValidIdPath(supabase, session, "198.51.100.12");
    assert.equal(res.dropboxPath, "/Iloilo_Public_Library_Uploads/valid_ids/abcdef123456.jpg");
  }
});

test("BUG-01c & BUG-02b: admin valid-id and cover routes enforce path pinning and X-Content-Type-Options: nosniff", () => {
  const adminValidIdSrc = fs.readFileSync(
    path.resolve("src/app/api/admin/valid-id/[userId]/route.ts"),
    "utf-8"
  );
  const coverSrc = fs.readFileSync(
    path.resolve("src/app/cover/[name]/route.ts"),
    "utf-8"
  );

  // Admin valid-id route must NOT blindly pass decryptedPath.startsWith("/") to downloadDropboxAsset
  assert.doesNotMatch(
    adminValidIdSrc,
    /decryptedPath\.startsWith\("\/"\)\s*\?\s*decryptedPath/,
    "Admin valid-id route must not blindly trust arbitrary leading-'/' Dropbox paths"
  );
  assert.match(
    adminValidIdSrc,
    /X-Content-Type-Options["']?\s*:\s*["']nosniff["']/,
    "Admin valid-id route must send X-Content-Type-Options: nosniff"
  );
  assert.match(
    coverSrc,
    /X-Content-Type-Options["']?\s*:\s*["']nosniff["']/,
    "Cover route must send X-Content-Type-Options: nosniff"
  );
});

// ---------------------------------------------------------------------------
// BUG-02: Magic-byte validation + metadata stripping on non-banner uploads
// ---------------------------------------------------------------------------

test("BUG-02a: uploadFileToDropboxFolder rejects spoofed bytes for book-covers, card-photos, and valid-ids", async () => {
  const htmlPayload = new TextEncoder().encode("<html><script>alert(1)</script></html>");

  for (const folder of ["book-covers", "card-photos", "valid-ids"]) {
    const fakeJpg = new File([htmlPayload], "evil.jpg", { type: "image/jpeg" });
    await assert.rejects(
      () => uploadFileToDropboxFolder(folder, fakeJpg),
      /signature|invalid/i,
      `Folder ${folder} must reject HTML bytes disguised as .jpg`
    );
  }

  const fakePdf = new File([htmlPayload], "evil.pdf", { type: "application/pdf" });
  await assert.rejects(
    () => uploadFileToDropboxFolder("valid-ids", fakePdf),
    /signature|invalid|pdf/i,
    "valid-ids must reject non-PDF bytes disguised as .pdf"
  );
});

test("BUG-02c: uploadFileToDropboxFolder strips JPEG metadata for book-covers, card-photos, and valid-ids", async () => {
  // Minimal valid JPEG with an APP1 EXIF segment ("Exif\0\0SECRET_GPS") before SOS (0xFF 0xDA)
  const exifPayload = new TextEncoder().encode("Exif\0\0SECRET_GPS");
  const app1Len = 2 + exifPayload.length;
  const jpegWithExif = new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xe1, (app1Len >> 8) & 0xff, app1Len & 0xff, ...exifPayload, // APP1 EXIF
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00, // SOF0 1x1 baseline frame
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, // SOS
    0xff, 0xd9, // EOI
  ]);

  const prevFetch = globalThis.fetch;
  const prevAppKey = process.env.DROPBOX_APP_KEY;
  const prevAppSecret = process.env.DROPBOX_APP_SECRET;
  const prevRefresh = process.env.DROPBOX_REFRESH_TOKEN;
  process.env.DROPBOX_APP_KEY = "test-key";
  process.env.DROPBOX_APP_SECRET = "test-secret";
  process.env.DROPBOX_REFRESH_TOKEN = "test-refresh";

  const uploadedBodies = [];
  globalThis.fetch = async (url, init) => {
    const urlStr = String(url);
    if (urlStr.includes("oauth2/token")) {
      return new Response(JSON.stringify({ access_token: "mock-token", expires_in: 3600 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (urlStr.includes("files/upload")) {
      const buf = init?.body instanceof Uint8Array
        ? init.body
        : new Uint8Array(await new Response(init?.body).arrayBuffer());
      uploadedBodies.push(buf);
      return new Response(JSON.stringify({ path_display: "/mock/uploaded.jpg" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new Error(`Unexpected fetch URL: ${urlStr}`);
  };

  try {
    for (const folder of ["book-covers", "card-photos", "valid-ids"]) {
      const file = new File([jpegWithExif], "photo.jpeg", { type: "image/jpeg" });
      await uploadFileToDropboxFolder(folder, file);
    }
    assert.equal(uploadedBodies.length, 3, "All 3 folders should upload valid JPEG");
    for (const body of uploadedBodies) {
      const asText = new TextDecoder("latin1").decode(body);
      assert.equal(
        asText.includes("SECRET_GPS"),
        false,
        "EXIF metadata must be stripped before uploading to Dropbox"
      );
    }
  } finally {
    globalThis.fetch = prevFetch;
    if (prevAppKey === undefined) delete process.env.DROPBOX_APP_KEY;
    else process.env.DROPBOX_APP_KEY = prevAppKey;
    if (prevAppSecret === undefined) delete process.env.DROPBOX_APP_SECRET;
    else process.env.DROPBOX_APP_SECRET = prevAppSecret;
    if (prevRefresh === undefined) delete process.env.DROPBOX_REFRESH_TOKEN;
    else process.env.DROPBOX_REFRESH_TOKEN = prevRefresh;
  }
});

// ---------------------------------------------------------------------------
// BUG-03: Rate-limiting admin step-up verification on /api/admin/data
// ---------------------------------------------------------------------------

test("BUG-03: verifyAdminStepUpFromRequest enforces rate limit before verifying PIN/password", async () => {
  clearRateLimitMemory();
  const adminSession = {
    userId: 1,
    email: "admin@iloilolibrary.gov.ph",
    role: "admin",
    sessionToken: "tok-admin-1",
  };
  const { supabase } = createMockDb({
    users: [makeAdminUser()],
  });

  let rateLimited = false;
  for (let i = 0; i < 12; i++) {
    try {
      await verifyAdminStepUpFromRequest(supabase, adminSession, {
        pinHeader: "000000",
        payload: {},
        required: true,
        route: "/api/admin/data",
      });
    } catch (err) {
      if (err && err.status === 429) {
        rateLimited = true;
        break;
      }
      assert.equal(err.status, 403);
    }
  }

  assert.equal(
    rateLimited,
    true,
    "Repeated failed step-up attempts on /api/admin/data must trigger 429 rate limit"
  );
  clearRateLimitMemory();
});

// ---------------------------------------------------------------------------
// BUG-04: Rate limits on staff change_password and set_pin
// ---------------------------------------------------------------------------

test("BUG-04: mutateAdminProfile enforces rate limits on change_password and set_pin", async () => {
  clearRateLimitMemory();
  const adminSession = {
    userId: 1,
    email: "admin@iloilolibrary.gov.ph",
    role: "admin",
    sessionToken: "tok-admin-1",
  };
  const { supabase } = createMockDb({
    users: [makeAdminUser()],
    login_sessions: [{ id: 1, user_id: 1, session_token: "tok-admin-1", logout_at: null }],
  });

  // 1) change_password
  let changePwRateLimited = false;
  for (let i = 0; i < 10; i++) {
    try {
      await mutateAdminProfile(supabase, adminSession, "change_password", {
        current_password: "WrongPassword@999",
        new_password: "NewStrongPassword@456",
        confirm_password: "NewStrongPassword@456",
      });
    } catch (err) {
      if (err && err.status === 429) {
        changePwRateLimited = true;
        break;
      }
      assert.equal(err.status, 403);
    }
  }
  assert.equal(changePwRateLimited, true, "Staff change_password must trigger 429 rate limit");

  // 2) set_pin
  let setPinRateLimited = false;
  for (let i = 0; i < 10; i++) {
    try {
      await mutateAdminProfile(supabase, adminSession, "set_pin", {
        password: "WrongPassword@999",
        pin: "123456",
        confirm: "123456",
      });
    } catch (err) {
      if (err && err.status === 429) {
        setPinRateLimited = true;
        break;
      }
      assert.equal(err.status, 403);
    }
  }
  assert.equal(setPinRateLimited, true, "Staff set_pin must trigger 429 rate limit");
  clearRateLimitMemory();
});

// ---------------------------------------------------------------------------
// BUG-05: Confirmed QR tokens expire & atomic replay protection
// ---------------------------------------------------------------------------

test("BUG-05a: consumeConfirmedQrToken rejects expired confirmed QR tokens", async () => {
  const prevSecret = process.env.SECRET_KEY;
  process.env.SECRET_KEY = TEST_SECRET;
  try {
    const expiredRow = {
      id: 10,
      token: "qr-expired-confirmed-token",
      user_id: 101,
      status: "confirmed",
      created_at: new Date(Date.now() - 120_000).toISOString(),
      expires_at: new Date(Date.now() - 10_000).toISOString(),
    };
    const { supabase } = createMockDb({
      users: [makeMemberUser()],
      qr_login_tokens: [expiredRow],
    });

    const res = await consumeConfirmedQrToken(supabase, expiredRow);
    assert.equal(res.ok, false, "Expired confirmed QR token must be rejected");
  } finally {
    if (prevSecret === undefined) delete process.env.SECRET_KEY;
    else process.env.SECRET_KEY = prevSecret;
  }
});

test("BUG-05b: consumeConfirmedQrToken atomically consumes token so replay fails", async () => {
  const prevSecret = process.env.SECRET_KEY;
  process.env.SECRET_KEY = TEST_SECRET;
  try {
    const tokenRow = {
      id: 11,
      token: "qr-single-use-token",
      user_id: 101,
      status: "confirmed",
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    };
    const { supabase } = createMockDb({
      users: [makeMemberUser()],
      qr_login_tokens: [tokenRow],
    });

    const first = await consumeConfirmedQrToken(supabase, tokenRow);
    assert.equal(first.ok, true, "First consumption of valid confirmed QR token must succeed");

    // Second call with the same row (simulating concurrent replay race) must fail
    const second = await consumeConfirmedQrToken(supabase, tokenRow);
    assert.equal(second.ok, false, "Replay of already-consumed QR token must fail");
  } finally {
    if (prevSecret === undefined) delete process.env.SECRET_KEY;
    else process.env.SECRET_KEY = prevSecret;
  }
});

test("BUG-05c: cleanupExpiredQrTokens also deletes expired confirmed rows", async () => {
  const pastIso = new Date(Date.now() - 60_000).toISOString();
  const futureIso = new Date(Date.now() + 60_000).toISOString();
  const { supabase, db } = createMockDb({
    qr_login_tokens: [
      { id: 1, token: "t1", user_id: 101, status: "confirmed", expires_at: pastIso },
      { id: 2, token: "t2", user_id: null, status: "pending", expires_at: pastIso },
      { id: 3, token: "t3", user_id: 101, status: "confirmed", expires_at: futureIso },
    ],
  });

  await cleanupExpiredQrTokens(supabase);
  assert.deepEqual(
    db.qr_login_tokens.map((r) => r.id),
    [3],
    "cleanupExpiredQrTokens must delete both expired pending and expired confirmed rows"
  );
});

// ---------------------------------------------------------------------------
// BUG-06: queryAccountsByRole includes otp_enabled, pin_enabled
// ---------------------------------------------------------------------------

test("BUG-06: queryAccountsByRole selects and returns otp_enabled and pin_enabled", async () => {
  const { supabase } = createMockDb({
    users: [
      makeAdminUser({ id: 1, otp_enabled: true, pin_enabled: true }),
      makeMemberUser({ id: 101, otp_enabled: true, pin_enabled: false }),
    ],
    login_sessions: [{ id: 1, user_id: 1, session_token: "tok-admin-1", logout_at: null }],
  });

  const result = await queryAccountsByRole(supabase, "users", 1, "tok-admin-1");
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].otp_enabled, true, "otp_enabled must be selected and returned");
  assert.equal(result.rows[0].pin_enabled, false, "pin_enabled must be selected and returned");
});
