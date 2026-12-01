import test from "node:test";
import assert from "node:assert/strict";
import { getInitials } from "../../src/components/shared/initials.ts";

test("getInitials handles two names, extra spaces, one name, empty, lowercase, Ñ, and three-word names", () => {
  assert.equal(getInitials("Juan", "Dela Cruz"), "JC");
  assert.equal(getInitials("  Juan   Carlos  ", "  Dela   Cruz  "), "JC");
  assert.equal(getInitials("Juan Dela Cruz"), "JC");
  assert.equal(getInitials("Maria"), "M");
  assert.equal(getInitials("", ""), "");
  assert.equal(getInitials(null, undefined), "");
  assert.equal(getInitials("   ", "   "), "");
  assert.equal(getInitials("ana", "santos"), "AS");
  assert.equal(getInitials("ñino", "peña"), "ÑP");
  assert.equal(getInitials("Ñina", "Álvarez"), "ÑÁ");
  assert.equal(getInitials("", "", "Juan Miguel Santos"), "JS");
});
