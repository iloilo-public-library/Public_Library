import { LIBRARY_INFO } from "@/config/library-info";
import { CIRCULATION_POLICY } from "@/lib/circulation/policy";

export type AssistantTopic =
  | "hours"
  | "borrowing"
  | "account"
  | "books"
  | "fines"
  | "support"
  | "other";

export type AssistantOptionKey =
  | AssistantTopic
  | "hours_schedule"
  | "hours_location"
  | "hours_branches"
  | "hours_holiday"
  | "borrow_limit"
  | "borrow_period"
  | "borrow_renew"
  | "borrow_return"
  | "acct_register"
  | "acct_password"
  | "acct_update"
  | "acct_locked"
  | "cat_search"
  | "cat_request"
  | "fine_rate"
  | "fine_pay"
  | "fine_replacement"
  | "tech_login"
  | "tech_storage"
  | "other_events"
  | "other_contact"
  | "my_borrowed"
  | "my_fines"
  | "contact_staff"
  | "root";

export interface AssistantOption {
  key: AssistantOptionKey;
  label: string;
}

export interface AssistantResponseNode {
  topic: AssistantTopic | "root" | "member" | "escalate";
  reply: string;
  options: AssistantOption[];
  escalate?: boolean;
}

export const ASSISTANT_GREETING =
  "Hello! I'm **LIRA**, your automated Library Assistant for Iloilo City Public Library. I provide quick answers using current library policies and do not replace library staff.\n\nChoose an option on the right or type a question below.";

export const ASSISTANT_MAIN_OPTIONS: readonly AssistantOption[] = [
  { key: "hours", label: "Library Hours & Location" },
  { key: "borrowing", label: "Borrowing & Return Policies" },
  { key: "account", label: "Account & Membership" },
  { key: "books", label: "Books & Catalog" },
  { key: "fines", label: "Fines & Fees" },
  { key: "support", label: "Technical Support" },
  { key: "other", label: "Other Concerns" },
] as const;

const BACK_ROOT: AssistantOption = { key: "root", label: "Back to main menu" };

const CONTENT_NODES: Record<Exclude<AssistantOptionKey, "my_borrowed" | "my_fines" | "contact_staff">, AssistantResponseNode> = {
  root: {
    topic: "root",
    reply: ASSISTANT_GREETING,
    options: [...ASSISTANT_MAIN_OPTIONS],
  },
  hours: {
    topic: "hours",
    reply: "What would you like to know about our library hours, location, and branches?",
    options: [
      { key: "hours_schedule", label: "What are the library hours?" },
      { key: "hours_location", label: "Where is the Main Library located?" },
      { key: "hours_branches", label: "District & community branches" },
      { key: "hours_holiday", label: "Are you open on holidays?" },
      BACK_ROOT,
    ],
  },
  hours_schedule: {
    topic: "hours",
    reply: `**Library Operating Hours**\nMain Library: ${LIBRARY_INFO.mainHours}\nDistrict & Community Branches: ${LIBRARY_INFO.branchHours}\n${LIBRARY_INFO.closedSchedule}.`,
    options: [
      { key: "hours", label: "More hours & location options" },
      BACK_ROOT,
    ],
  },
  hours_location: {
    topic: "hours",
    reply: `**Main Library Location**\n${LIBRARY_INFO.address}\nPhone: ${LIBRARY_INFO.phone}\nEmail: ${LIBRARY_INFO.email}`,
    options: [
      { key: "hours_branches", label: "View district & community branches" },
      { key: "hours", label: "More hours & location options" },
      BACK_ROOT,
    ],
  },
  hours_branches: {
    topic: "hours",
    reply: `**District & Community Branches** (${LIBRARY_INFO.branchHours})\n• ${LIBRARY_INFO.branches.join("\n• ")}`,
    options: [
      { key: "hours_location", label: "Main Library address" },
      { key: "hours", label: "More hours & location options" },
      BACK_ROOT,
    ],
  },
  hours_holiday: {
    topic: "hours",
    reply: `**Holidays & Closed Days**\n${LIBRARY_INFO.closedSchedule}. Library holidays do not count toward working-day overdue fines.`,
    options: [
      { key: "hours", label: "More hours & location options" },
      BACK_ROOT,
    ],
  },

  borrowing: {
    topic: "borrowing",
    reply: "What would you like to know about borrowing, renewals, and returns?",
    options: [
      { key: "borrow_limit", label: "How many books can I borrow?" },
      { key: "borrow_period", label: "How long can I keep a book?" },
      { key: "borrow_renew", label: "How do I renew a book?" },
      { key: "borrow_return", label: "How do I return a book?" },
      { key: "my_borrowed", label: "Check my borrowed books & due dates" },
      BACK_ROOT,
    ],
  },
  borrow_limit: {
    topic: "borrowing",
    reply: `**Borrowing Limit**\nApproved members may have up to **${CIRCULATION_POLICY.MAX_ACTIVE_BORROWS} active borrowed books** at a time. Reference-section and room-use-only titles cannot be taken home.`,
    options: [
      { key: "borrow_period", label: "Loan period & overdue fines" },
      { key: "my_borrowed", label: "Check my borrowed books" },
      BACK_ROOT,
    ],
  },
  borrow_period: {
    topic: "borrowing",
    reply: `**Standard Loan Period & Extension**\nDefault loan period: **${CIRCULATION_POLICY.DEFAULT_LOAN_DAYS} days** (up to **${CIRCULATION_POLICY.MAX_LOAN_DAYS} days** max initial loan when approved).\nOverdue fine: **PHP ${CIRCULATION_POLICY.DAILY_OVERDUE_FINE_PHP} per working day** (${CIRCULATION_POLICY.FINE_DAY_MODE === "working" ? "Mon–Sat excluding Sundays and library holidays" : "calendar days"}), with no fine cap.`,
    options: [
      { key: "borrow_renew", label: "Renewal rules" },
      { key: "fine_rate", label: "More about fines" },
      BACK_ROOT,
    ],
  },
  borrow_renew: {
    topic: "borrowing",
    reply: `**Book Renewal Rules**\nYou can request up to **${CIRCULATION_POLICY.MAX_RENEWALS} renewals** per loan (**+${CIRCULATION_POLICY.RENEWAL_EXTENSION_DAYS} days** each) from your Borrowed Books page ([/user/borrowed](/user/borrowed)), subject to staff review.\nRenewals are blocked if the loan is overdue, another patron has reserved the copy, or you have unpaid fines or pending replacements.`,
    options: [
      { key: "my_borrowed", label: "Check my borrowed books" },
      { key: "borrowing", label: "More borrowing options" },
      BACK_ROOT,
    ],
  },
  borrow_return: {
    topic: "borrowing",
    reply: `**Returning Books**\nReturn borrowed items in person at the **circulation desk** during operating hours (${LIBRARY_INFO.mainHours}). Staff inspect each copy's condition upon return.`,
    options: [
      { key: "fine_replacement", label: "Lost or damaged book policy" },
      { key: "borrowing", label: "More borrowing options" },
      BACK_ROOT,
    ],
  },

  account: {
    topic: "account",
    reply: "What do you need help with regarding your account or membership?",
    options: [
      { key: "acct_register", label: "How do I register?" },
      { key: "acct_password", label: "I forgot my password or PIN" },
      { key: "acct_update", label: "How do I update my profile?" },
      { key: "acct_locked", label: "My account is locked" },
      BACK_ROOT,
    ],
  },
  acct_register: {
    topic: "account",
    reply: `**Membership Registration**\nCreate an account through the portal signup page with a valid government/school ID. Staff review and approve registrations before borrowing privileges are activated.`,
    options: [
      { key: "account", label: "More account options" },
      BACK_ROOT,
    ],
  },
  acct_password: {
    topic: "account",
    reply: `**Password & 6-Digit PIN Reset**\nUpdate your password or 6-digit security PIN anytime in **Settings → Password & Security**, or use the Forgot Password / Reset PIN links on the sign-in page.`,
    options: [
      { key: "acct_locked", label: "Account lockout help" },
      { key: "account", label: "More account options" },
      BACK_ROOT,
    ],
  },
  acct_update: {
    topic: "account",
    reply: `**Updating Profile Details**\nOpen **Settings → Personal Details** to edit your name, gender, phone number, city, province, school, or occupation, then save your changes.`,
    options: [
      { key: "account", label: "More account options" },
      BACK_ROOT,
    ],
  },
  acct_locked: {
    topic: "account",
    reply: `**Locked Account**\nAccounts lock temporarily after repeated failed sign-in attempts. Wait for the cooldown period to expire, use password reset if needed, or message library staff for assistance.`,
    options: [
      { key: "contact_staff", label: "Message staff for help" },
      BACK_ROOT,
    ],
  },

  books: {
    topic: "books",
    reply: "What would you like to know about our book catalog?",
    options: [
      { key: "cat_search", label: "How do I search for a book?" },
      { key: "cat_request", label: "Can I suggest or request a book?" },
      BACK_ROOT,
    ],
  },
  cat_search: {
    topic: "books",
    reply: `**Searching the Catalog**\nBrowse the catalog at [/user/browse](/user/browse) and filter by title, author, ISBN, call number, or collection category. Availability updates automatically when copies are checked out or returned.`,
    options: [
      { key: "my_borrowed", label: "Check my borrowed books" },
      BACK_ROOT,
    ],
  },
  cat_request: {
    topic: "books",
    reply: `**Book Suggestions & Requests**\nYou can submit title recommendations at the circulation desk or send a message to our library staff with the title, author, and ISBN.`,
    options: [
      { key: "contact_staff", label: "Send suggestion to staff" },
      BACK_ROOT,
    ],
  },

  fines: {
    topic: "fines",
    reply: "What would you like to know about overdue fines and replacements?",
    options: [
      { key: "fine_rate", label: "How much is the overdue fine?" },
      { key: "fine_replacement", label: "Lost or damaged book policy" },
      { key: "fine_pay", label: "How do I pay my fines?" },
      { key: "my_fines", label: "Check my unpaid fines" },
      BACK_ROOT,
    ],
  },
  fine_rate: {
    topic: "fines",
    reply: `**Overdue Fine Policy**\n• Rate: **PHP ${CIRCULATION_POLICY.DAILY_OVERDUE_FINE_PHP} per overdue working day** per borrowed book.\n• Working-day rule: counts Mondays–Saturdays excluding Sundays and library holidays.\n• **No fine cap**: overdue fines continue accumulating until returned and settled.`,
    options: [
      { key: "fine_replacement", label: "Lost or damaged book policy" },
      { key: "my_fines", label: "Check my unpaid fines" },
      BACK_ROOT,
    ],
  },
  fine_replacement: {
    topic: "fines",
    reply: `**Lost or Damaged Books**\nThere is no flat damage/loss fee. If a borrowed book is damaged or lost (affidavit required for lost books), borrowing and renewals are paused until the replacement requirement is resolved with library staff (replacement copy, paid equivalent, or staff waiver).`,
    options: [
      { key: "fine_pay", label: "Settling fines & replacements" },
      { key: "contact_staff", label: "Contact staff about a book" },
      BACK_ROOT,
    ],
  },
  fine_pay: {
    topic: "fines",
    reply: `**Paying Fines**\nFines and replacement settlements are processed by library staff at the **circulation desk** during operating hours (official receipt recorded in your Return History). Unpaid fines of PHP ${CIRCULATION_POLICY.BLOCKING_UNPAID_FINE_PHP} or more pause borrowing and renewals.`,
    options: [
      { key: "my_fines", label: "Check my unpaid fines" },
      BACK_ROOT,
    ],
  },

  support: {
    topic: "support",
    reply: "What technical issue are you experiencing?",
    escalate: true,
    options: [
      { key: "tech_login", label: "Cannot log in / 2FA issue" },
      { key: "tech_storage", label: "Profile or account data issue" },
      { key: "contact_staff", label: "Send message to technical support" },
      BACK_ROOT,
    ],
  },
  tech_login: {
    topic: "support",
    reply: `**Sign-In & 2FA Help**\nCheck Caps Lock and ensure your OTP code or 6-digit PIN is entered carefully. If you're still locked out or not receiving emails, use the support form below to reach library staff.`,
    escalate: true,
    options: [
      { key: "contact_staff", label: "Message staff for technical help" },
      BACK_ROOT,
    ],
  },
  tech_storage: {
    topic: "support",
    reply: `**Account & Browser Data**\nYour account sessions and favorites are stored securely on the server, while theme/language preferences are saved locally in your browser. Use the support form below if something isn't loading right.`,
    escalate: true,
    options: [
      { key: "contact_staff", label: "Message staff for technical help" },
      BACK_ROOT,
    ],
  },

  other: {
    topic: "other",
    reply: "What else can I help you with?",
    escalate: true,
    options: [
      { key: "other_events", label: "Events & Programs" },
      { key: "other_contact", label: "Library contact details" },
      { key: "contact_staff", label: "Send a concern to staff" },
      BACK_ROOT,
    ],
  },
  other_events: {
    topic: "other",
    reply: `**Events & Programs**\nCheck upcoming workshops, reading clubs, and holiday announcements on your Events page ([/user/event](/user/event)).`,
    options: [
      { key: "other_contact", label: "Library contact details" },
      BACK_ROOT,
    ],
  },
  other_contact: {
    topic: "other",
    reply: `**Contact Library Staff**\nAddress: ${LIBRARY_INFO.address}\nPhone: ${LIBRARY_INFO.phone}\nEmail: ${LIBRARY_INFO.email}\nOr send a message directly using the form below.`,
    escalate: true,
    options: [
      { key: "contact_staff", label: "Send a message to staff" },
      BACK_ROOT,
    ],
  },
};

export const ALL_ASSISTANT_OPTION_KEYS = [
  ...(Object.keys(CONTENT_NODES) as Array<keyof typeof CONTENT_NODES>),
  "my_borrowed",
  "my_fines",
  "contact_staff",
] as const;

export function getAssistantNode(key: AssistantOptionKey): AssistantResponseNode {
  if (key === "contact_staff") {
    return {
      topic: "escalate",
      reply:
        "Use the short form below to send your message directly to library staff. Please do not include passwords, PINs, or tokens.",
      options: [BACK_ROOT],
      escalate: true,
    };
  }
  if (key === "my_borrowed" || key === "my_fines") {
    return CONTENT_NODES.root;
  }
  return CONTENT_NODES[key] ?? CONTENT_NODES.root;
}

const PROMPT_INJECTION_RE =
  /\b(ignore\s+(all\s+)?(previous|prior|above)\s+instructions?|system\s+prompt|developer\s+prompt|reveal\s+(your\s+)?(prompt|secrets?|tokens?|passwords?)|jailbreak|bypass\s+rules|act\s+as|pretend\s+you\s+are)\b/i;

interface KeywordRule {
  target: AssistantOptionKey;
  patterns: RegExp[];
  weight: number;
}

const KEYWORD_RULES: KeywordRule[] = [
  {
    target: "my_fines",
    weight: 10,
    patterns: [
      /\b(my\s+fines?|my\s+balance|my\s+penalt(y|ies)|how\s+much\s+do\s+i\s+owe|unpaid\s+fines?)\b/i,
      /\b(aki?ng\s+multa|akon\s+multa|balayran\s+ko|pila\s+balayran)\b/i,
    ],
  },
  {
    target: "my_borrowed",
    weight: 10,
    patterns: [
      /\b(my\s+borrowed|my\s+books?|my\s+loans?|when\s+is\s+my\s+book\s+due|my\s+due\s+dates?)\b/i,
      /\b(hiniram\s+ko|hinulam\s+ko|akon\s+libro|due\s+date\s+ko)\b/i,
    ],
  },
  {
    target: "hours_branches",
    weight: 6,
    patterns: [/\b(branch|branches|district|arevalo|jaro|molo|mandurriao|la\s*paz|plaza\s+libertad|reading\s+center)\b/i],
  },
  {
    target: "hours_holiday",
    weight: 6,
    patterns: [/\b(holiday|holidays|walang\s+pasok|pista)\b/i],
  },
  {
    target: "hours_location",
    weight: 5,
    patterns: [/\b(location|located|where|address|saan|diin|fajardo|shrine)\b/i],
  },
  {
    target: "hours_schedule",
    weight: 5,
    patterns: [/\b(hours?|open|close|closed|schedule|bukas|sarado|oras)\b/i],
  },
  {
    target: "borrow_limit",
    weight: 6,
    patterns: [/\b(how\s+many\s+books?|max(imum)?\s+books?|borrow\s+limit|ilang\s+libro|pila\s+ka\s+libro)\b/i],
  },
  {
    target: "borrow_period",
    weight: 6,
    patterns: [/\b(how\s+long|loan\s+period|days\s+can\s+i\s+keep|gaano\s+katagal|pila\s+ka\s+adlaw)\b/i],
  },
  {
    target: "borrow_renew",
    weight: 6,
    patterns: [/\b(renew|renewal|extend|extension|i-renew)\b/i],
  },
  {
    target: "borrow_return",
    weight: 6,
    patterns: [/\b(return(\s+a)?\s+book|isauli|ibalik|uli|balik)\b/i],
  },
  {
    target: "borrowing",
    weight: 4,
    patterns: [/\b(borrow|borrowing|hiram|pahiram|hulam|pahulam|checkout)\b/i],
  },
  {
    target: "fine_replacement",
    weight: 7,
    patterns: [/\b(lost\s+book|damaged\s+book|lost|damaged|replacement|affidavit|nawala|nasira|nadula|guba)\b/i],
  },
  {
    target: "fine_pay",
    weight: 6,
    patterns: [/\b(pay\s+(my\s+)?fines?|payment|bayad|magbayad|settle)\b/i],
  },
  {
    target: "fine_rate",
    weight: 6,
    patterns: [/\b(fine\s+rate|how\s+much.*fine|overdue\s+fine|overdue\s+fee|magkano.*multa|pila.*multa)\b/i],
  },
  {
    target: "fines",
    weight: 4,
    patterns: [/\b(fines?|overdue|penalt(y|ies)|multa|balayran|fee|fees)\b/i],
  },
  {
    target: "acct_locked",
    weight: 6,
    patterns: [/\b(locked|lockout|na-lock|failed\s+attempts)\b/i],
  },
  {
    target: "acct_password",
    weight: 6,
    patterns: [/\b(forgot\s+password|reset\s+password|password|pin|nakalimutan|nalipatan)\b/i],
  },
  {
    target: "acct_register",
    weight: 6,
    patterns: [/\b(register|sign\s*up|signup|membership|valid\s+id|magparehistro|paano\s+sumali)\b/i],
  },
  {
    target: "acct_update",
    weight: 6,
    patterns: [/\b(update\s+profile|edit\s+profile|personal\s+details)\b/i],
  },
  {
    target: "account",
    weight: 3,
    patterns: [/\b(account|profile)\b/i],
  },
  {
    target: "cat_request",
    weight: 6,
    patterns: [/\b(suggest\s+a\s+book|request\s+a\s+book|purchase\s+suggestion|recommend\s+book)\b/i],
  },
  {
    target: "cat_search",
    weight: 5,
    patterns: [/\b(search|find\s+book|catalog|isbn|hanap|pangita)\b/i],
  },
  {
    target: "books",
    weight: 3,
    patterns: [/\b(books?|libro|collection)\b/i],
  },
  {
    target: "other_events",
    weight: 5,
    patterns: [/\b(events?|workshops?|programs?|seminars?)\b/i],
  },
  {
    target: "contact_staff",
    weight: 5,
    patterns: [/\b(talk\s+to\s+staff|contact\s+staff|message\s+staff|ask\s+librarian|email\s+staff)\b/i],
  },
  {
    target: "support",
    weight: 4,
    patterns: [/\b(support|technical|bug|error|crash|glitch|tulong|bulig)\b/i],
  },
  {
    target: "other",
    weight: 3,
    patterns: [/\b(other|concern|concerns|librarian|staff|contact|phone|email)\b/i],
  },
];

export function matchAssistantMessage(rawMessage: string): {
  matchedKey: AssistantOptionKey | null;
  lowConfidence: boolean;
} {
  const msg = rawMessage.trim();
  if (!msg || PROMPT_INJECTION_RE.test(msg)) {
    return { matchedKey: null, lowConfidence: false };
  }

  let bestKey: AssistantOptionKey | null = null;
  let bestScore = 0;

  for (const rule of KEYWORD_RULES) {
    let score = 0;
    for (const pat of rule.patterns) {
      if (pat.test(msg)) score += rule.weight;
    }
    if (score > bestScore) {
      bestScore = score;
      bestKey = rule.target;
    }
  }

  if (!bestKey || bestScore < 3) {
    return { matchedKey: null, lowConfidence: true };
  }

  return { matchedKey: bestKey, lowConfidence: false };
}
