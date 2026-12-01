import test from "node:test";
import assert from "node:assert/strict";
import {
  uploadFileToDropboxFolder,
  deleteBookCoverByRef,
  isValidBookCoverRef,
  MAX_BOOK_COVER_BYTES,
  MAX_BOOK_COVER_WIDTH,
} from "../../src/lib/storage/index.ts";
import { bookMutationPayloadSchema } from "../../src/validators/admin.ts";
import { mutateBooks } from "../../src/repositories/books.ts";
import { isStaffRole, verifyRepositoryActor } from "../../src/lib/auth/rbac.ts";
import { STAFF_ROLES } from "../../src/config/constants.ts";
import { ForbiddenError } from "../../src/lib/errors.ts";

function makeSyntheticPng(width, height, withMetadata = false) {
  const sig = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const makeChunk = (type, data) => {
    const out = new Uint8Array(12 + data.length);
    const len = data.length;
    out[0] = (len >>> 24) & 0xff;
    out[1] = (len >>> 16) & 0xff;
    out[2] = (len >>> 8) & 0xff;
    out[3] = len & 0xff;
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    return out;
  };
  const ihdr = new Uint8Array(13);
  ihdr[0] = (width >>> 24) & 0xff;
  ihdr[1] = (width >>> 16) & 0xff;
  ihdr[2] = (width >>> 8) & 0xff;
  ihdr[3] = width & 0xff;
  ihdr[4] = (height >>> 24) & 0xff;
  ihdr[5] = (height >>> 16) & 0xff;
  ihdr[6] = (height >>> 8) & 0xff;
  ihdr[7] = height & 0xff;
  ihdr[8] = 8;
  ihdr[9] = 2;

  const chunks = [sig, makeChunk("IHDR", ihdr)];
  if (withMetadata) {
    chunks.push(makeChunk("eXIf", new TextEncoder().encode("SECRET_EXIF")));
    chunks.push(makeChunk("tEXt", new TextEncoder().encode("Comment\0Author")));
  }
  chunks.push(makeChunk("IDAT", Uint8Array.from([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01])));
  chunks.push(makeChunk("IEND", new Uint8Array(0)));
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function makeFakeGifBytes() {
  const bytes = new Uint8Array(32);
  bytes.set(new TextEncoder().encode("GIF89a"), 0);
  return bytes;
}

function createMockSupabase(initial = {}) {
  const db = {
    users: structuredClone(
      initial.users ?? [
        { id: 1, role: "admin", is_active: true, is_approved: true, is_locked: false, lock_until: null },
        { id: 2, role: "librarian", is_active: true, is_approved: true, is_locked: false, lock_until: null },
        { id: 3, role: "user", is_active: true, is_approved: true, is_locked: false, lock_until: null },
      ]
    ),
    books: structuredClone(initial.books ?? []),
    book_inventory: structuredClone(initial.book_inventory ?? []),
    book_copies: structuredClone(initial.book_copies ?? []),
    library_card_books: structuredClone(initial.library_card_books ?? []),
    system_settings: structuredClone(initial.system_settings ?? []),
  };

  function from(table) {
    const state = { table, op: "select", filters: [], inFilters: [], payload: null };

    const applyFilters = (rows) =>
      rows.filter((row) => {
        const eqOk = state.filters.every(([col, val]) => row[col] === val);
        const inOk = state.inFilters.every(([col, vals]) => Array.isArray(vals) && vals.includes(row[col]));
        return eqOk && inOk;
      });

    const exec = () => {
      const list = db[table] ?? (db[table] = []);
      if (state.op === "select") {
        return { data: applyFilters(list), error: null };
      }
      if (state.op === "update") {
        const targets = applyFilters(list);
        for (const t of targets) Object.assign(t, state.payload);
        return { data: targets, error: null };
      }
      if (state.op === "insert") {
        const rows = Array.isArray(state.payload) ? state.payload : [state.payload];
        for (const r of rows) list.push({ id: list.length + 100, ...r });
        return { data: rows, error: null };
      }
      if (state.op === "delete") {
        const matched = applyFilters(list);
        const ids = new Set(matched.map((m) => m.id));
        db[table] = list.filter((row) => !ids.has(row.id));
        return { data: matched, error: null };
      }
      return { data: null, error: null };
    };

    const builder = {
      select() {
        return builder;
      },
      update(payload) {
        state.op = "update";
        state.payload = payload;
        return builder;
      },
      insert(payload) {
        state.op = "insert";
        state.payload = payload;
        return builder;
      },
      delete() {
        state.op = "delete";
        return builder;
      },
      eq(col, val) {
        state.filters.push([col, val]);
        return builder;
      },
      in(col, vals) {
        state.inFilters.push([col, vals]);
        return builder;
      },
      order() {
        return builder;
      },
      limit() {
        return builder;
      },
      maybeSingle() {
        const { data } = exec();
        return Promise.resolve({ data: data[0] ?? null, error: null });
      },
      then(resolve, reject) {
        return Promise.resolve(exec()).then(resolve, reject);
      },
    };
    return builder;
  }

  return { db, from };
}

test("1. Book cover upload rejects wrong types (.gif, .txt), fake extension, oversized (>2MB), and >1600px width", async () => {
  await assert.rejects(
    () => uploadFileToDropboxFolder("book-covers", new File([makeFakeGifBytes()], "anim.gif", { type: "image/gif" })),
    /Unsupported book cover type/i
  );

  await assert.rejects(
    () => uploadFileToDropboxFolder("book-covers", new File([new TextEncoder().encode("plain text")], "notes.txt", { type: "text/plain" })),
    /Unsupported book cover type/i
  );

  await assert.rejects(
    () =>
      uploadFileToDropboxFolder(
        "book-covers",
        new File([new TextEncoder().encode("<html>not really a jpeg</html>")], "fake.jpg", { type: "image/jpeg" })
      ),
    /Invalid image file signature/i
  );

  const oversized = new Uint8Array(MAX_BOOK_COVER_BYTES + 64);
  oversized.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  await assert.rejects(
    () => uploadFileToDropboxFolder("book-covers", new File([oversized], "huge.png", { type: "image/png" })),
    /2 MB or smaller/i
  );

  const tooWide = makeSyntheticPng(MAX_BOOK_COVER_WIDTH + 1, 900);
  await assert.rejects(
    () => uploadFileToDropboxFolder("book-covers", new File([tooWide], "wide.png", { type: "image/png" })),
    /1600px/i
  );
});

test("2. Book cover upload strips EXIF metadata, generates 32-hex server name, and returns /cover/<name>", async () => {
  const prevEnv = {
    key: process.env.DROPBOX_APP_KEY,
    secret: process.env.DROPBOX_APP_SECRET,
    refresh: process.env.DROPBOX_REFRESH_TOKEN,
    folder: process.env.DROPBOX_COVERS_FOLDER,
  };
  const origFetch = globalThis.fetch;
  let uploadedBytes = null;
  let uploadedPath = null;

  process.env.DROPBOX_APP_KEY = "test-key";
  process.env.DROPBOX_APP_SECRET = "test-secret";
  process.env.DROPBOX_REFRESH_TOKEN = "test-refresh";
  process.env.DROPBOX_COVERS_FOLDER = "/Test_Book_Covers";

  globalThis.fetch = async (url, init) => {
    const sUrl = String(url);
    if (sUrl.includes("oauth2/token")) {
      return new Response(JSON.stringify({ access_token: "mock-token", expires_in: 3600 }), { status: 200 });
    }
    if (sUrl.includes("files/upload")) {
      const apiArg = JSON.parse(String(init?.headers?.["Dropbox-API-Arg"] ?? "{}"));
      uploadedPath = apiArg.path;
      uploadedBytes = new Uint8Array(init?.body);
      return new Response(JSON.stringify({ id: "id:1" }), { status: 200 });
    }
    return new Response("unexpected", { status: 500 });
  };

  try {
    const pngWithExif = makeSyntheticPng(800, 1200, true);
    const result = await uploadFileToDropboxFolder(
      "book-covers",
      new File([pngWithExif], "../../evil-name.png", { type: "image/png" })
    );
    assert.match(result.name, /^[a-f0-9]{32}\.png$/);
    assert.equal(result.url, `/cover/${result.name}`);
    assert.equal(uploadedPath, `/Test_Book_Covers/${result.name}`);
    assert.ok(uploadedBytes);
    assert.equal(new TextDecoder().decode(uploadedBytes).includes("SECRET_EXIF"), false);
  } finally {
    globalThis.fetch = origFetch;
    process.env.DROPBOX_APP_KEY = prevEnv.key;
    process.env.DROPBOX_APP_SECRET = prevEnv.secret;
    process.env.DROPBOX_REFRESH_TOKEN = prevEnv.refresh;
    process.env.DROPBOX_COVERS_FOLDER = prevEnv.folder;
  }
});

test("3. Member role is denied (403) while admin and librarian are allowed for book-covers", async () => {
  assert.equal(isStaffRole("user"), false);
  assert.equal(isStaffRole("admin"), true);
  assert.equal(isStaffRole("librarian"), true);

  const sb = createMockSupabase();
  await assert.rejects(
    () => verifyRepositoryActor(sb, 3, STAFF_ROLES),
    (err) => err instanceof ForbiddenError && err.status === 403
  );
  const libActor = await verifyRepositoryActor(sb, 2, STAFF_ROLES);
  assert.equal(libActor.role, "librarian");
});

test("4. bookMutationPayloadSchema allows /cover/<32hex> and rejects event-banners, external URLs, and paths", () => {
  const validCover = `/cover/${"a".repeat(32)}.webp`;
  assert.equal(isValidBookCoverRef(validCover), true);

  const ok = bookMutationPayloadSchema.safeParse({
    title: "Noli Me Tangere",
    author: "Jose Rizal",
    thumbnail_url: validCover,
  });
  assert.equal(ok.success, true);
  assert.equal(ok.data.thumbnail_url, validCover);

  const cleared = bookMutationPayloadSchema.safeParse({
    title: "Noli Me Tangere",
    author: "Jose Rizal",
    thumbnail_url: "",
  });
  assert.equal(cleared.success, true);
  assert.equal(cleared.data.thumbnail_url, null);

  for (const badRef of [
    `/cover/events/${"b".repeat(32)}.jpg`,
    "https://evil.example.com/cover.jpg",
    "/Iloilo_Public_Library_Uploads/valid_ids/id.png",
    "/cover/../../secret.png",
    "not-a-cover.png",
  ]) {
    const res = bookMutationPayloadSchema.safeParse({
      title: "Noli Me Tangere",
      author: "Jose Rizal",
      thumbnail_url: badRef,
    });
    assert.equal(res.success, false, `Expected validator to reject ${badRef}`);
  }
});

test("5. Replacing, removing, or deleting a book cleans up the old cover and logs/ignores cleanup errors", async () => {
  const oldRef = `/cover/${"a".repeat(32)}.jpg`;
  const newRef = `/cover/${"b".repeat(32)}.png`;
  const delRef = `/cover/${"c".repeat(32)}.webp`;

  const prevEnv = {
    key: process.env.DROPBOX_APP_KEY,
    secret: process.env.DROPBOX_APP_SECRET,
    refresh: process.env.DROPBOX_REFRESH_TOKEN,
    folder: process.env.DROPBOX_COVERS_FOLDER,
  };
  const origFetch = globalThis.fetch;
  const deletedPaths = [];
  let failDeletes = false;

  process.env.DROPBOX_APP_KEY = "test-key";
  process.env.DROPBOX_APP_SECRET = "test-secret";
  process.env.DROPBOX_REFRESH_TOKEN = "test-refresh";
  process.env.DROPBOX_COVERS_FOLDER = "/Test_Book_Covers";

  globalThis.fetch = async (url, init) => {
    const sUrl = String(url);
    if (sUrl.includes("oauth2/token")) {
      return new Response(JSON.stringify({ access_token: "mock-token", expires_in: 3600 }), { status: 200 });
    }
    if (sUrl.includes("files/delete_v2")) {
      const body = JSON.parse(String(init?.body ?? "{}"));
      deletedPaths.push(body.path);
      if (failDeletes) {
        return new Response("dropbox down", { status: 500 });
      }
      return new Response(JSON.stringify({ metadata: { name: "ok" } }), { status: 200 });
    }
    return new Response("unexpected", { status: 500 });
  };

  try {
    const sb = createMockSupabase({
      books: [
        { id: 10, title: "Book 1", author: "Author 1", thumbnail_url: oldRef, is_borrowable: true },
        { id: 11, title: "Book 2", author: "Author 2", thumbnail_url: delRef, is_borrowable: true },
      ],
      book_inventory: [
        { id: 1, book_id: 10, volumes: 1, available_copies: 1, damaged_copies: 0, lost_copies: 0 },
        { id: 2, book_id: 11, volumes: 1, available_copies: 1, damaged_copies: 0, lost_copies: 0 },
      ],
    });
    const adminSession = { userId: 1, email: "admin@library.local", role: "admin", name: "Admin" };

    await mutateBooks(sb, adminSession, "update", 10, {
      title: "Book 1",
      author: "Author 1",
      thumbnail_url: newRef,
    });
    assert.deepEqual(deletedPaths, [`/Test_Book_Covers/${"a".repeat(32)}.jpg`]);

    // Removing cover when Dropbox delete fails must log & not fail the main request
    failDeletes = true;
    await mutateBooks(sb, adminSession, "update", 10, {
      title: "Book 1",
      author: "Author 1",
      thumbnail_url: null,
    });
    assert.deepEqual(deletedPaths, [
      `/Test_Book_Covers/${"a".repeat(32)}.jpg`,
      `/Test_Book_Covers/${"b".repeat(32)}.png`,
    ]);

    // Deleting book cleans up its cover and succeeds even if delete_v2 fails
    failDeletes = false;
    await mutateBooks(sb, adminSession, "delete", 11, {});
    assert.deepEqual(deletedPaths, [
      `/Test_Book_Covers/${"a".repeat(32)}.jpg`,
      `/Test_Book_Covers/${"b".repeat(32)}.png`,
      `/Test_Book_Covers/${"c".repeat(32)}.webp`,
    ]);

    assert.equal(await deleteBookCoverByRef(`/cover/events/${"d".repeat(32)}.jpg`), false);
  } finally {
    globalThis.fetch = origFetch;
    process.env.DROPBOX_APP_KEY = prevEnv.key;
    process.env.DROPBOX_APP_SECRET = prevEnv.secret;
    process.env.DROPBOX_REFRESH_TOKEN = prevEnv.refresh;
    process.env.DROPBOX_COVERS_FOLDER = prevEnv.folder;
  }
});
