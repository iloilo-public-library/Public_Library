# Project Overview: Iloilo City Public Library Digital Modernization
**Prepared for:** Iloilo City Public Library Stakeholders, Management & Staff  
**Facility:** Iloilo City Public Library — *Dr. Graciano Lopez Jaena Learning Resource Center & Museum*  
**Date:** December 2026  
**Project Status:** Version 3.0 (Hardened Release) — Ready for Head IT Review & Hosting Handover  

---

## 1. Overview (In Plain Language)

We upgraded the **Iloilo City Public Library Management System** from its old single-computer prototype (**Python Flask + XAMPP MySQL**) into a **modern, cloud-ready web portal (Next.js + Supabase PostgreSQL)** built to run cleanly and safely for citizens, librarians, and city IT administrators.

Think of this upgrade like **moving from a single back-office filing computer into a 24/7, fireproof city library portal**:
- **Citizens and students** can check available books from their phones, sign up online with their Valid ID and privacy consent, save favorites, track due dates, and request loan renewals without waiting in line.
- **Librarians** can track every single physical copy of a book (including which exact copy is damaged or lost), issue permanent wallet-sized library cards, print clean borrowing slips, and record returns and fines accurately while keeping sensitive patron contact details private.
- **Library Management & IT** get automatic working-day fine calculation, role-based permissions, daily/manual Dropbox cloud backups, a complete activity log, and a clear path to host the system on City Hall's DASMO MySQL server in the future.

---

## 2. Why We Upgraded Instead of Patching the Old System

Inspecting the old prototype (`Public_Library_System`) showed **six major limits** that made it risky for permanent public city service:

| Area | Old Prototype | New Version 3.0 Platform | Why This Matters for the Library |
| :--- | :--- | :--- | :--- |
| **Reliability & Access** | Depended on one local XAMPP computer (`127.0.0.1:5000`) and local folders. If that computer shut down, everything went offline. | Runs on **modern cloud hosting** with automatic HTTPS web security. | No single office PC can take the library offline. Staff and patrons can access it reliably from anywhere. |
| **Search Speed & Scale** | Older full-page reloads and encrypted book titles blocked fast keyword search and category filtering. | Instant web catalog with smart indexes built for **1,000,000+ records**, plus plain-language tags like *Shelf Location* and *Available to Borrow*. | Visitors and students find books quickly even during busy school exam weeks. |
| **Privacy & RA 10173 Compliance** | Encrypted public book fields while leaving security gaps in form checks and missing explicit privacy consent tracking. | **Targeted privacy protection**: passwords, PINs, OTPs, and Valid IDs stay protected, every new member explicitly agrees to the RA 10173 Data Privacy notice, and patron phone/address/ID details are hidden from non-admin staff. | Meets government data privacy rules while keeping public book search fast and readable. |
| **Individual Copy Accountability** | Only counted total copies under a title. Staff could not tell *which* physical copy was damaged or lost. | Every copy gets its own **Accession Number** (for example, `ICPL-0001-C001`) and **Condition Status** (*Good, Fair, Damaged, Destroyed, Lost, Under Repair*). | Full accountability for every physical book owned by Iloilo City. |
| **Fines, Cards & Anti-Error Checks** | Allowed accidental double-clicks, mismatched stock counts, or unverified returns, and lacked permanent cards. | **All-or-nothing transactions** prevent double-borrowing the last copy, calculate fines in **exact centavos** (₱10/working day excluding Sundays & library holidays, capped at ₱500), block duplicate fine payments, and print **permanent wallet-sized cards**. | Eliminates stock count drift, calculation mistakes, and paper card reprints on every visit. |
| **Backups & Future Migration** | Used local Python timers and two mixed tech stacks (Python + PHP/XAMPP + Node). | **One unified TypeScript/Next.js system** with Dropbox cloud backups, automated CI safety tests, and documented readiness for **DASMO MySQL**. | Lower maintenance cost and safer long-term handover to City Hall IT. |

---

## 3. What Each Group Gets Today

### For Citizens, Students & Researchers
- **Easy Online Book Search (`/browse`):** Filter by topic, author, ISBN, accession number, or *Available Now*. Plain labels clearly show *Shelf Location / Call Number* and *Reading Room Only* status before visiting.
- **3-Step Online Registration:** Apply from home with a Valid ID upload and clear RA 10173 Data Privacy consent.
- **Flexible, Safer Sign-In:** Sign in using your password, a QR scan, an optional email One-Time Passcode (OTP), or a 6-digit PIN, with email self-service reset if forgotten.
- **Personal Member Portal:** Check active loans and due dates, submit renewal requests, browse favorites and past history, read announcements, and pick **English, Filipino, or Hiligaynon** plus **6 accessible themes** (including dark and high-contrast daylight options).

### For Librarians & Front-Desk Staff
- **All-in-One Desk Workspace:** Catalog books (with optional ISBN auto-fill), issue Member and Walk-In Borrower library cards, print permanent physical ID cards and transaction receipts, handle returns and renewals, collect overdue fines, and report damaged or lost copies.
- **Built-In Mistake Prevention:** The system stops two staff members from lending the same copy at the exact same moment, blocks borrowing above 5 books or when unpaid fines reach ₱1.00 or more, blocks Reference Section books from leaving the building, and requires an affidavit note for lost books.
- **Patron Borrow Requests & Zero-Typing Auto-Fill:** Registered patrons can submit borrow requests directly from the catalog, and staff can review pending requests and auto-fill the Borrowing Form with one click.
- **Focused Privacy Boundary:** Librarians can do all daily circulation work smoothly without ever exposing private patron phone numbers, home addresses, or Valid ID scans.

### For Administrators & City IT Operations
- **Full Oversight Dashboard:** Live counts of books, active loans, overdue items, pending applications, and system status.
- **Admin-Only Governance Tools:** Approve staff accounts, change roles, waive fines (with mandatory written reason), settle lost-book replacement cases, declare library closed holidays (so late fines pause automatically), export safe CSV spreadsheets, view audit logs, trigger Dropbox backups, and toggle maintenance or emergency lockdown modes.
- **Verified Hardening:** Tested across **104 security, concurrency, and accessibility checks** with **130 automated Vitest regression tests**, TypeScript checks, and linting passing continuously.

---

## 4. Final Steps Before Official Launch

To go live smoothly in production, complete these **three handover steps**:
1. **Apply All Database Scripts:** Verify migrations `001_initial_schema.sql` through `025_fix_borrow_rpc_and_constraints.sql` are applied in order in the Supabase SQL Editor so copy tracking, fine rules, holiday exclusions, consent timestamps, borrow requests, and atomic checkout/return procedures are active.
2. **Confirm Official Production Keys:** Enter the official library email sender (`RESEND_*`), Dropbox backup tokens (`DROPBOX_*`), encryption/signing keys, cron secret (`CRON_SECRET`), and overdue fine cap (`MAXIMUM_OVERDUE_FINE_CAP_PHP=500`) in the hosting environment settings.
3. **Run Staff Walkthrough & Final Verification:** Complete a brief orientation using the desk workflows in Sections 3, 5, and 6 of [SRS_MANUSCRIPT_ILOILO_PUBLIC_LIBRARY.md](file:///c:/Users/neil/publiclibrary/docs/SRS_MANUSCRIPT_ILOILO_PUBLIC_LIBRARY.md), run the live smoke checks, and open the portal to the public.

---

*Prepared by Group 3 — Dr. Graciano Lopez Jaena Learning Resource Center & Museum.*
