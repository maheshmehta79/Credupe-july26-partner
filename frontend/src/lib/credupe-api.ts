/**
 * Credupe Backend API client
 * =========================================================================
 * Same-origin fetch wrapper. All traffic now flows through Next.js Route
 * Handlers (a thin BFF) that hold the JWT in `httpOnly` cookies — no token
 * is ever readable by JavaScript, so XSS can't lift the session.
 *
 *   /api/auth/*       — login/register/logout/refresh/me (cookies set here)
 *   /api/proxy/[...]  — generic catch-all to NestJS, auto-refreshes on 401
 *
 * Public shape (`credupeApi.*`, `CredupeApiError`) is kept identical to the
 * old localStorage client so consumers don't need to change.
 */

// All BFF routes are same-origin → empty base. We keep one variable so the
// place to point at a non-default mount point (e.g. /bff) stays obvious.
const BFF = "";

const AUTH_BASE = `${BFF}/bff/auth`;
const PROXY_BASE = `${BFF}/bff/proxy`;

export interface CredupeEnvelope<T> {
  success: boolean;
  data: T | null;
  error: { code?: string; status?: number; message: string[] } | null;
}

export class CredupeApiError extends Error {
  status: number;
  code?: string;
  messages: string[];
  constructor(status: number, messages: string[], code?: string) {
    super(messages[0] ?? `HTTP ${status}`);
    this.status = status;
    this.code = code;
    this.messages = messages;
  }
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * In-memory cache of the authenticated user. We can't peek inside the
 * httpOnly cookie, so we mirror the `/me` response here for synchronous
 * checks like the old `isAuthenticated()` and `useAuth` consumers.
 */
type Me = { sub: string; email: string; role: string } | null;
let _meCache: Me = null;
const _meListeners = new Set<(m: Me) => void>();
function setMe(m: Me) {
  _meCache = m;
  _meListeners.forEach((fn) => fn(m));
}

async function call<T>(
  base: string,
  method: Method,
  path: string,
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {};
  if (body != null) headers["Content-Type"] = "application/json";

  const resp = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body != null ? JSON.stringify(body) : undefined,
    credentials: "include",
    cache: "no-store",
  });

  const json: CredupeEnvelope<T> = await resp
    .json()
    .catch(() => ({ success: false, data: null, error: { message: [`HTTP ${resp.status}`] } }));

  if (!resp.ok || !json.success) {
    const err = json.error ?? { message: [`HTTP ${resp.status}`] };
    throw new CredupeApiError(resp.status, err.message, err.code);
  }
  return json.data as T;
}

function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  return call<T>(PROXY_BASE, method, path, body);
}

function authCall<T>(method: Method, path: string, body?: unknown): Promise<T> {
  return call<T>(AUTH_BASE, method, path, body);
}

// ─── Typed API surfaces ─────────────────────────────────────────────────────
export type LoanType =
  | "PERSONAL_LOAN" | "HOME_LOAN" | "LOAN_AGAINST_PROPERTY" | "BUSINESS_LOAN"
  | "CAR_LOAN" | "USED_CAR_LOAN" | "TWO_WHEELER_LOAN" | "EDUCATION_LOAN"
  | "GOLD_LOAN" | "MICRO_LOAN" | "CREDIT_CARD";

export type ApplicationStatus =
  | "LEAD" | "LOGIN" | "DOC_PENDING" | "UNDER_REVIEW"
  | "APPROVED" | "REJECTED" | "DISBURSED" | "CANCELLED";

export interface AuthUser { id: string; email: string; role: "CUSTOMER" | "PARTNER" | "ADMIN" }
export interface AuthSession { user: AuthUser; expiresIn: number }

export interface Paged<T> { items: T[]; total: number; page: number; pageSize: number; totalPages?: number; }

export const credupeApi = {
  base: PROXY_BASE,

  /** Subscribe to session changes (login/logout). Returns an unsubscribe fn. */
  onAuthChange(fn: (me: Me) => void) {
    _meListeners.add(fn);
    return () => _meListeners.delete(fn);
  },
  /** Cached `/me` snapshot — null when logged out. */
  getCachedUser(): Me { return _meCache; },

  auth: {
    async register(input: {
      email: string; password: string; firstName?: string; lastName?: string;
      mobile?: string; role?: "CUSTOMER" | "PARTNER"; businessName?: string;
    }) {
      const res = await authCall<AuthSession>("POST", "/register", input);
      // Mirror /me shape so consumers stay consistent.
      setMe({ sub: res.user.id, email: res.user.email, role: res.user.role });
      return res;
    },
    async login(email: string, password: string) {
      const res = await authCall<AuthSession>("POST", "/login", { email, password });
      setMe({ sub: res.user.id, email: res.user.email, role: res.user.role });
      return res;
    },
    async logout() {
      try { await authCall<{ ok: boolean }>("POST", "/logout"); }
      catch (err) {
        if (typeof process !== "undefined" && process.env.NODE_ENV !== "production") {
          console.warn("[credupe-api] logout request failed:", err);
        }
      }
      setMe(null);
    },
    async requestOtp(mobile: string) {
      return authCall<{ destination: string; expiresInSec: number; devOtp?: string }>(
        "POST", "/otp/request", { destination: mobile },
      );
    },
    async verifyOtp(mobile: string, code: string) {
      const res = await authCall<AuthSession>("POST", "/otp/verify", { destination: mobile, code });
      setMe({ sub: res.user.id, email: res.user.email, role: res.user.role });
      return res;
    },
    async me() {
      const me = await authCall<{ sub: string; email: string; role: string }>("GET", "/me");
      setMe(me);
      return me;
    },
    /**
     * Synchronous "do I have a session?" check. Reflects the in-memory cache;
     * call `await credupeApi.auth.me()` once on boot to populate it.
     */
    isAuthenticated() { return _meCache != null; },
  },

  customers: {
    me() { return request<any>("GET", "/customers/me"); },
    update(patch: Record<string, any>) { return request<any>("PATCH", "/customers/me", patch); },
  },

  loanProducts: {
    list(q: { loanType?: LoanType; page?: number; pageSize?: number; search?: string } = {}) {
      const qs = new URLSearchParams(q as any).toString();
      return request<Paged<any>>("GET", `/loan-products${qs ? `?${qs}` : ""}`);
    },
    eligibility(input: {
      loanType: LoanType; amount: number; tenureMonths?: number;
      monthlyIncome?: number; cibilScore?: number; city?: string; state?: string;
    }) {
      return request<{ count: number; offers: any[] }>("POST", "/loan-products/eligibility", input);
    },
  },

  quotes: {
    create(input: {
      loanType: LoanType; amount: number; tenureMonths: number;
      monthlyIncome?: number; cibilScore?: number; city?: string; state?: string;
      fullName?: string; mobile?: string; email?: string;
    }) {
      return request<any>("POST", "/quotes", input);
    },
    get(id: string) { return request<any>("GET", `/quotes/${id}`); },
    apply(id: string, input: { productId?: string; purpose?: string } = {}) {
      return request<any>("POST", `/quotes/${id}/apply`, input);
    },
  },

  applications: {
    create(input: {
      loanType: LoanType; amountRequested: number; tenureMonths: number;
      productId?: string; purpose?: string; formData?: Record<string, any>;
    }) {
      return request<any>("POST", "/loan-applications", input);
    },
    mine(q: { page?: number; pageSize?: number; status?: ApplicationStatus } = {}) {
      const qs = new URLSearchParams(q as any).toString();
      return request<Paged<any>>("GET", `/loan-applications/mine${qs ? `?${qs}` : ""}`);
    },
    get(id: string) { return request<any>("GET", `/loan-applications/${id}`); },
    cancel(id: string, note?: string) {
      return request<any>("POST", `/loan-applications/${id}/transition`, { toStatus: "CANCELLED", note });
    },
  },

  leads: {
    create(input: {
      customerName: string; customerMobile: string; customerEmail?: string;
      loanType: LoanType; amountRequested?: number; productId?: string;
      city?: string; notes?: string;
    }) { return request<any>("POST", "/leads", input); },
    list(q: { page?: number; pageSize?: number; status?: string } = {}) {
      const qs = new URLSearchParams(q as any).toString();
      return request<Paged<any>>("GET", `/leads${qs ? `?${qs}` : ""}`);
    },
  },

  documents: {
    presign(input: { fileName: string; mimeType?: string; tag?: string; applicationId?: string }) {
      return request<{ storageKey: string; key: string; uploadUrl: string; method: "PUT"; headers: Record<string, string>; expiresInSec: number }>(
        "POST", "/documents/presign", input,
      );
    },
    register(input: { storageKey: string; fileName: string; mimeType?: string; sizeBytes?: number; tag?: string; applicationId?: string }) {
      return request<any>("POST", "/documents", input);
    },
    list(applicationId?: string) {
      return request<any[]>("GET", `/documents${applicationId ? `?applicationId=${encodeURIComponent(applicationId)}` : ""}`);
    },
  },

  // ─── Partner onboarding (OTP-driven wizard) ───────────────────────────────
  partnerOnboarding: {
    start(input: { email: string; mobile: string; contactPerson: string }) {
      return request<{ onboardingToken: string; expiresInSec: number }>(
        "POST", "/partner-onboarding/start", input,
      );
    },
    requestOtp(input: { channel: "mobile" | "email"; destination: string; onboardingToken: string }) {
      return request<{ channel: string; destination: string; expiresInSec: number; devOtp?: string }>(
        "POST", "/partner-onboarding/otp/request", input,
      );
    },
    verifyOtp(input: { channel: "mobile" | "email"; destination: string; code: string; onboardingToken: string }) {
      return request<{ onboardingToken: string; mobileVerified: boolean; emailVerified: boolean; bothVerified: boolean }>(
        "POST", "/partner-onboarding/otp/verify", input,
      );
    },
    /** Finalise hits a dedicated BFF route so the access/refresh cookies are set. */
    async finalize(input: {
      onboardingToken: string;
      businessName: string;
      gstNumber?: string;
      panNumber?: string;
      city?: string;
      state?: string;
      pincode?: string;
      address?: string;
      password?: string;
      bankName?: string;
      accountHolder?: string;
      accountNumber?: string;
      ifsc?: string;
      kycDocuments?: Array<{ tag: string; fileName: string; mimeType?: string; sizeBytes?: number }>;
    }) {
      const res = await authCall<{
        user: { id: string; email: string; role: string };
        partner: { id: string; partnerCode: string; businessName: string; onboardingStep: string; tier: string };
        expiresIn: number;
        generatedPassword?: string;
      }>("POST", "/partner-onboarding-finalize", input);
      setMe({ sub: res.user.id, email: res.user.email, role: res.user.role });
      return res;
    },
  },

  // ─── Partner dashboard (post-login) ────────────────────────────────────────
  partner: {
    me() { return request<any>("GET", "/partners/me"); },
    update(patch: Record<string, any>) { return request<any>("PATCH", "/partners/me", patch); },
    home() { return request<any>("GET", "/partner-dashboard/home"); },
    earnings() { return request<any>("GET", "/partner-dashboard/earnings"); },
    documents() { return request<any[]>("GET", "/partner-dashboard/documents"); },
    leaderboard(metric: "disbursed" | "leads" | "commission" = "disbursed", limit = 25) {
      return request<{
        metric: string;
        total: number;
        top: Array<{
          rank: number; partnerId: string; partnerCode: string | null;
          businessName: string; city: string | null; tier: string | null;
          value: number; isMe: boolean;
        }>;
        me: {
          rank: number; partnerId: string; partnerCode: string | null;
          businessName: string; city: string | null; tier: string | null;
          value: number; isMe: boolean;
        } | null;
      }>("GET", `/partner-dashboard/leaderboard?metric=${metric}&limit=${limit}`);
    },
    commissionRules() {
      return request<Array<{
        loanType: string; ruleType: "PERCENT" | "FLAT";
        payoutPct: number | null; flatAmount: number | null;
        notes: string | null; active: boolean;
      }>>("GET", "/commission-rules");
    },
  },

  notifications: {
    list(unreadOnly = false) {
      return request<Paged<any>>("GET", `/notifications${unreadOnly ? "?unreadOnly=true" : ""}`);
    },
    markRead(id: string) { return request<any>("PATCH", `/notifications/${id}/read`); },
    markAllRead() { return request<any>("PATCH", "/notifications/read-all"); },
  },

  /** Loan-Intelligence portfolio: user's aggregated loans + Sahamati AA consent flow. */
  portfolio: {
    me() { return request<any>("GET", "/portfolio/me"); },
    demo() { return request<any>("GET", "/portfolio/demo"); },
    requestConsent() { return request<{ consentHandle: string; redirectUrl: string; status: string; expiresAt: string; mocked: boolean }>("POST", "/portfolio/aa/consent"); },
    consentStatus(handle: string) {
      return request<{ status: string; approvedAt?: string; consumedAt?: string; errorReason?: string }>("GET", `/portfolio/aa/consent/${encodeURIComponent(handle)}`);
    },
    sync(handle: string) {
      return request<{ synced: number; deactivated: number; status: string }>("POST", `/portfolio/aa/consent/${encodeURIComponent(handle)}/sync`);
    },
    removeLoan(id: string) { return request<{ id: string; removed: boolean }>("DELETE", `/portfolio/loans/${encodeURIComponent(id)}`); },
    applyBalanceTransfer(
      loanId: string,
      input: {
        targetLender?: string;
        targetRatePct?: number;
        expectedMonthlySaving?: number;
        expectedLifetimeSaving?: number;
        productId?: string;
      } = {},
    ) {
      return request<{ application: any; sourceLoanId: string; message: string }>(
        "POST",
        `/portfolio/loans/${encodeURIComponent(loanId)}/balance-transfer`,
        input,
      );
    },
  },

  health() { return request<any>("GET", "/health"); },
};

export type CredupeApi = typeof credupeApi;
export default credupeApi;
