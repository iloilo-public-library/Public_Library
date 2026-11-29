import { NextResponse } from "next/server";
import { isAdminRole, requireSession, verifyRepositoryActor } from "@/lib/auth/rbac";
import { toErrorResponse } from "@/lib/errors";
import { createSupabaseServerClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import { safeDecryptPii } from "@/lib/crypto/fernet";
import { isDropboxConfigured } from "@/lib/storage/dropbox";
import { downloadDropboxAsset, DROPBOX_FOLDERS } from "@/lib/storage";
import { recordAuditEvent } from "@/lib/audit/audit-logger";

export async function GET(
  _request: Request,
  context: { params: Promise<{ userId: string }> }
) {
  let session;
  try {
    session = await requireSession();
  } catch (err) {
    return toErrorResponse(err);
  }

  const { userId: rawUserId } = await context.params;
  const userId = Number(rawUserId);
  if (!Number.isInteger(userId) || userId <= 0) {
    return NextResponse.json({ error: "Invalid user ID." }, { status: 400 });
  }

  // Matches legacy-flask/routes/admin_routes.py line 935: only Administrators (or the account owner) may view Valid IDs
  if (!isAdminRole(session.role) && session.userId !== userId) {
    return NextResponse.json(
      { error: "Forbidden — administrator privileges required to view Valid IDs." },
      { status: 403 }
    );
  }

  if (!getSupabaseSecretKey()) {
    return NextResponse.json(
      { error: "SUPABASE_SECRET_KEY is not configured." },
      { status: 503 }
    );
  }

  if (!isDropboxConfigured()) {
    return NextResponse.json(
      { error: "Dropbox storage is not configured." },
      { status: 503 }
    );
  }

  const supabase = createSupabaseServerClient(true);
  try {
    const actor = await verifyRepositoryActor(
      supabase,
      session.userId,
      ["admin", "librarian", "user"],
      session.sessionToken
    );
    if (actor.role !== "admin" && actor.id !== userId) {
      return NextResponse.json(
        { error: "Forbidden — administrator privileges required to view Valid IDs." },
        { status: 403 }
      );
    }
  } catch (err) {
    return toErrorResponse(err);
  }

  const { data: user, error } = await supabase
    .from("users")
    .select("valid_id_path")
    .eq("id", userId)
    .single();

  if (error || !user || !user.valid_id_path) {
    return NextResponse.json({ error: "Valid ID not found for this user." }, { status: 404 });
  }

  const decryptedPath = safeDecryptPii(user.valid_id_path).trim();
  if (!decryptedPath) {
    return NextResponse.json({ error: "Valid ID path is unavailable." }, { status: 404 });
  }

  // Support both full Dropbox path ("/Iloilo_Public_Library_Uploads/valid_ids/...") and bare filename
  const dropboxPath = decryptedPath.startsWith("/")
    ? decryptedPath
    : `${DROPBOX_FOLDERS["valid-ids"]().replace(/\/+$/, "")}/${decryptedPath.replace(/^.*[\\/]/, "")}`;

  const asset = await downloadDropboxAsset(dropboxPath);
  if (!asset) {
    return NextResponse.json({ error: "Valid ID file not found in Dropbox." }, { status: 404 });
  }

  await recordAuditEvent(
    {
      action: "view_valid_id",
      resource: "valid_id",
      actorId: session.userId,
      targetId: userId,
      actorEmail: session.email,
      actorRole: session.role,
      route: `/api/admin/valid-id/${userId}`,
      method: "GET",
    },
    supabase
  );

  return new NextResponse(Buffer.from(asset.bytes), {
    status: 200,
    headers: {
      "Content-Type": asset.contentType,
      "Cache-Control": "private, no-store",
    },
  });
}
