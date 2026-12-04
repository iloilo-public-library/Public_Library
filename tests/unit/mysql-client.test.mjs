import assert from "node:assert/strict";
import test from "node:test";

const ENV_KEYS = [
  "DB_DRIVER",
  "DB_HOST",
  "DB_PORT",
  "DB_USER",
  "DB_PASSWORD",
  "DB_NAME",
  "DB_SSL",
];

function clearDbEnv() {
  for (const key of ENV_KEYS) {
    delete process.env[key];
  }
}

test("importing src/lib/db/mysql.ts does not connect or throw when DB_* vars are unset", async () => {
  const snapshot = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  try {
    clearDbEnv();
    const mod = await import("../../src/lib/db/mysql.ts");
    assert.equal(typeof mod.getMysqlPool, "function");
    assert.equal(typeof mod.query, "function");
    assert.equal(typeof mod.ping, "function");
    assert.equal(typeof mod.closeMysql, "function");
    await mod.closeMysql();
  } finally {
    for (const key of ENV_KEYS) {
      if (snapshot[key] === undefined) delete process.env[key];
      else process.env[key] = snapshot[key];
    }
  }
});

test("getMysqlPool() throws naming missing DB_HOST without leaking any secret value", async () => {
  const snapshot = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  const sentinelSecret = "SUPER_SECRET_PASSWORD_SENTINEL_12345";
  const mod = await import("../../src/lib/db/mysql.ts");

  try {
    clearDbEnv();
    process.env.DB_USER = "lib_user";
    process.env.DB_PASSWORD = sentinelSecret;
    process.env.DB_NAME = "library_db";

    assert.throws(
      () => mod.getMysqlPool(),
      (err) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /DB_HOST/);
        assert.equal(err.message.includes(sentinelSecret), false);
        return true;
      }
    );
    await mod.closeMysql();
  } finally {
    await mod.closeMysql();
    for (const key of ENV_KEYS) {
      if (snapshot[key] === undefined) delete process.env[key];
      else process.env[key] = snapshot[key];
    }
  }
});

test("DB_DRIVER=mysql routes createSupabaseServerClient() to MySQL adapter and queries iloilo_public_library_db", async () => {
  const snapshot = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  const { createSupabaseServerClient, getActiveDbDriver, isSupabaseConfigured } =
    await import("../../src/lib/db/supabase.ts");
  const { closeMysql } = await import("../../src/lib/db/mysql.ts");

  try {
    process.env.DB_DRIVER = "mysql";
    process.env.DB_HOST = "127.0.0.1";
    process.env.DB_PORT = "3306";
    process.env.DB_USER = "root";
    process.env.DB_PASSWORD = "";
    process.env.DB_NAME = "iloilo_public_library_db";

    assert.equal(getActiveDbDriver(), "mysql");
    assert.equal(isSupabaseConfigured(), true);

    const db = createSupabaseServerClient(true);
    const res = await db
      .from("books")
      .select("id", { count: "exact", head: true });
    assert.equal(res.error, null);
    assert.equal(typeof res.count, "number");

    const usersRes = await db
      .from("users")
      .select("id, role, is_active")
      .limit(5);
    assert.equal(usersRes.error, null);
    assert.ok(Array.isArray(usersRes.data));
    for (const row of usersRes.data) {
      assert.equal(typeof row.is_active, "boolean");
    }
  } finally {
    await closeMysql();
    for (const key of ENV_KEYS) {
      if (snapshot[key] === undefined) delete process.env[key];
      else process.env[key] = snapshot[key];
    }
  }
});
