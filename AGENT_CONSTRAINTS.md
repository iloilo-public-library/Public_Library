# 🛑 AGENT CONSTRAINTS & CONTRIBUTION RULES

**READ BEFORE WRITING ANY CODE.** 
This repository has recently completed a rigorous, 5-wave security and regression audit covering 104 test cases (OWASP Top 10, RA 10173 Data Privacy, and DASMO MySQL Portability). The current baseline is **hardened and locked**. 

Your primary directive is: **DO NOT BREAK THE BASELINE.** 

You are only permitted to make changes that strictly fall into one of these 4 categories:
1. **Security Enhancements:** Adding *more* security (e.g., new rate limits, stricter validation).
2. **Quality of Life (QoL):** Performance improvements, bug fixes, or developer experience (DX) tooling.
3. **UI/UX:** Visual improvements, layout changes, or adding new features to the frontend.
4. **DASMO Portability:** Moving Supabase-specific code to app-layer logic to prepare for the future MySQL migration.

---

## 🚫 FORBIDDEN ACTIONS (DO NOT DESTROY THESE)
If you touch any of these, you will fail the CI pipeline and break the government handover:
- **DO NOT** remove or weaken the strict CSP in `next.config.ts` (no `unsafe-eval` or `unsafe-inline` in production).
- **DO NOT** remove the `requireSession`, `requireStaff`, or `requireAdmin` guards from any API route.
- **DO NOT** revert peso currency math to floating-point numbers. **All money must be calculated in integer centavos.**
- **DO NOT** remove the ₱500.00 `MAXIMUM_OVERDUE_FINE_CAP` in `policy.ts`.
- **DO NOT** remove the fail-closed `503` logic in `middleware.ts` if the database goes down.
- **DO NOT** remove the RA 10173 mandatory privacy consent checkbox in `SignupWizard.tsx`.
- **DO NOT** bypass the atomic RPCs (`create_book_with_copies`, `borrow_book_copy_atomic`). Never insert into `books`, `book_inventory`, and `book_copies` separately outside a transaction.
- **DO NOT** edit migrations `001` through `020`. If a schema change is needed, create `021_*.sql`.

---

## 🛠️ MANDATORY VERIFICATION (The "No-Break" Rule)
Before you finish your task or submit a Pull Request, you **MUST** run the following commands in the terminal and they **MUST exit with code 0**:

```powershell
npx tsc --noEmit
npm run lint
npm test
npx playwright test
```
*Note: If your UI change alters the DOM, you must update the Playwright tests. **Never** change a test to expect insecure behavior just to make it pass.*

---

## 🏛️ ARCHITECTURE RULES (For DASMO Handover)
DASMO City Hall will migrate this system to a MySQL server in the future. Therefore:
- **App-Layer Auth is King:** Never rely solely on Postgres RLS for security. Always enforce authorization in the Next.js API route.
- **No New Postgres-Only Features:** Avoid adding new `jsonb` queries, partial indexes, or PL/pgSQL RPCs unless absolutely necessary. 
- **State Machines:** If you add a new feature (e.g., new hold status), you must update the server-side state machine validation, not just the UI.

---

## ✅ HOW TO ADD A NEW FEATURE (Example)
If you want to add a "Dark Mode Toggle" to the footer:
1. Check that it doesn't violate the WCAG 2.1 AA contrast rules in `wave3-uiux.test.ts`.
2. Add the toggle to the UI.
3. Add a test in `tests/e2e/uiuxagent.spec.ts` to verify it works via keyboard navigation.
4. Run `npm test` and `npx playwright test`.
5. If green, commit.

**If you are unsure if a change violates the audit baseline, run `npm test` first. If it fails, DO NOT COMMIT.**
