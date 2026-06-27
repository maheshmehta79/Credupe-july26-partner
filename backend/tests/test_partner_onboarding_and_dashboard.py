"""
Backend tests for Partner Onboarding, Partner Dashboard, and Commission Rules.
Covers:
  - POST /api/v1/partner-onboarding/start (+ duplicate email/mobile 409)
  - POST /api/v1/partner-onboarding/otp/request (+ channel/destination mismatch)
  - POST /api/v1/partner-onboarding/otp/verify (success + wrong-code 401)
  - POST /api/v1/partner-onboarding/finalize (rejection on un-verified, success path, CRD-PA monotonic)
  - GET  /api/v1/partner-dashboard/home, earnings, leaderboard, documents
  - GET/PUT /api/v1/commission-rules + RBAC
  - Deprecated /api/v1/auth/register with role=PARTNER -> 400
"""
import os
import re
import time
import uuid
import pytest
import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "https://a1e4285d-ebc3-4f75-b186-393a24c16937.preview.emergentagent.com").rstrip("/")
API = f"{BASE_URL}/api/v1"

PARTNER_EMAIL = "partner@credupe.local"
PARTNER_PASSWORD = "Partner@123"
ADMIN_EMAIL = "admin@credupe.local"
ADMIN_PASSWORD = "Admin@12345"


# ─── Fixtures ──────────────────────────────────────────────────────────────
@pytest.fixture(scope="session")
def s():
    sess = requests.Session()
    sess.headers.update({"Content-Type": "application/json"})
    return sess


def _login(s, email, password):
    r = s.post(f"{API}/auth/login", json={"email": email, "password": password}, timeout=15)
    assert r.status_code == 200, f"Login failed for {email}: {r.status_code} {r.text}"
    body = r.json()
    data = body.get("data", body)
    return data["accessToken"]


@pytest.fixture(scope="session")
def partner_token(s):
    return _login(s, PARTNER_EMAIL, PARTNER_PASSWORD)


@pytest.fixture(scope="session")
def admin_token(s):
    return _login(s, ADMIN_EMAIL, ADMIN_PASSWORD)


def auth(token):
    return {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}


def _unwrap(r):
    """Backend wraps responses as {success, data} sometimes. Return body either way."""
    body = r.json()
    if isinstance(body, dict) and "data" in body and "success" in body:
        return body["data"]
    return body


# ─── Onboarding tests ──────────────────────────────────────────────────────
class TestPartnerOnboarding:
    def _unique(self):
        suffix = uuid.uuid4().hex[:8]
        return {
            "email": f"TEST_partner_{suffix}@credupe.test",
            "mobile": f"+9199{int(time.time()) % 100000000:08d}",
            "contactPerson": f"Test Partner {suffix}",
        }

    def test_start_returns_onboarding_token(self, s):
        payload = self._unique()
        r = s.post(f"{API}/partner-onboarding/start", json=payload, timeout=15)
        assert r.status_code == 200, r.text
        body = _unwrap(r)
        assert "onboardingToken" in body
        assert isinstance(body["onboardingToken"], str) and len(body["onboardingToken"]) > 20
        assert body.get("expiresInSec") == 1800

    def test_start_duplicate_partner_email_409(self, s):
        r = s.post(
            f"{API}/partner-onboarding/start",
            json={
                "email": PARTNER_EMAIL,
                "mobile": "+919876543210",
                "contactPerson": "Dup Tester",
            },
            timeout=15,
        )
        assert r.status_code == 409, f"Expected 409, got {r.status_code}: {r.text}"

    def test_otp_request_mismatch_400(self, s):
        payload = self._unique()
        start = _unwrap(s.post(f"{API}/partner-onboarding/start", json=payload, timeout=15))
        token = start["onboardingToken"]
        # Mismatched mobile destination
        r = s.post(
            f"{API}/partner-onboarding/otp/request",
            json={
                "channel": "mobile",
                "destination": "+910000000000",
                "onboardingToken": token,
            },
            timeout=15,
        )
        assert r.status_code == 400, f"Expected 400 mismatch, got {r.status_code}: {r.text}"

    def test_full_flow_finalize_creates_partner_with_crd_code(self, s):
        payload = self._unique()
        start = _unwrap(s.post(f"{API}/partner-onboarding/start", json=payload, timeout=15))
        token = start["onboardingToken"]

        # Request mobile OTP
        r = s.post(
            f"{API}/partner-onboarding/otp/request",
            json={"channel": "mobile", "destination": payload["mobile"], "onboardingToken": token},
            timeout=15,
        )
        assert r.status_code == 200, r.text
        otp_mob = _unwrap(r)
        assert "devOtp" in otp_mob, "devOtp should be exposed in dev mode"
        mobile_code = otp_mob["devOtp"]

        # Verify wrong OTP -> 401
        bad = s.post(
            f"{API}/partner-onboarding/otp/verify",
            json={
                "channel": "mobile",
                "destination": payload["mobile"],
                "code": "000000" if mobile_code != "000000" else "111111",
                "onboardingToken": token,
            },
            timeout=15,
        )
        assert bad.status_code == 401, f"Bad OTP should 401, got {bad.status_code}: {bad.text}"

        # Verify correct OTP
        vr = s.post(
            f"{API}/partner-onboarding/otp/verify",
            json={
                "channel": "mobile",
                "destination": payload["mobile"],
                "code": mobile_code,
                "onboardingToken": token,
            },
            timeout=15,
        )
        assert vr.status_code == 200, vr.text
        v = _unwrap(vr)
        assert v["mobileVerified"] is True
        assert v["emailVerified"] is False
        token = v["onboardingToken"]

        # Try finalize with only mobile verified -> 400
        fbad = s.post(
            f"{API}/partner-onboarding/finalize",
            json={"onboardingToken": token, "businessName": "ACME Test Partners"},
            timeout=15,
        )
        assert fbad.status_code == 400, f"Finalize w/o email-verified should 400, got {fbad.status_code}"

        # Email OTP request + verify
        er = _unwrap(s.post(
            f"{API}/partner-onboarding/otp/request",
            json={"channel": "email", "destination": payload["email"], "onboardingToken": token},
            timeout=15,
        ))
        email_code = er["devOtp"]
        ev = _unwrap(s.post(
            f"{API}/partner-onboarding/otp/verify",
            json={"channel": "email", "destination": payload["email"], "code": email_code, "onboardingToken": token},
            timeout=15,
        ))
        assert ev["emailVerified"] is True and ev["mobileVerified"] is True
        assert ev["bothVerified"] is True
        token = ev["onboardingToken"]

        # Finalize — include kycDocuments[] metadata (no presign/register involved)
        fr = s.post(
            f"{API}/partner-onboarding/finalize",
            json={
                "onboardingToken": token,
                "businessName": "ACME Test Partners",
                "city": "Bengaluru",
                "state": "KA",
                "pincode": "560001",
                "kycDocuments": [
                    {"tag": "PAN", "fileName": "pan.pdf", "mimeType": "application/pdf", "sizeBytes": 1024},
                    {"tag": "AADHAAR", "fileName": "aadhaar.pdf", "mimeType": "application/pdf", "sizeBytes": 2048},
                    {"tag": "PHOTO", "fileName": "photo.jpg", "mimeType": "image/jpeg", "sizeBytes": 4096},
                    {"tag": "CHEQUE", "fileName": "cheque.pdf", "mimeType": "application/pdf", "sizeBytes": 1500},
                ],
            },
            timeout=20,
        )
        assert fr.status_code == 201, f"Finalize failed: {fr.status_code} {fr.text}"
        body = _unwrap(fr)
        assert "accessToken" in body and "refreshToken" in body
        assert re.match(r"^CRD-PA\d{5}$", body["partner"]["partnerCode"]), \
            f"Bad partnerCode: {body['partner']['partnerCode']}"
        assert body["user"]["role"] == "PARTNER"

        # Verify documents were created server-side via finalize.
        new_token = body["accessToken"]
        dr = s.get(
            f"{API}/partner-dashboard/documents",
            headers={"Authorization": f"Bearer {new_token}"},
            timeout=15,
        )
        assert dr.status_code == 200, dr.text
        docs_body = _unwrap(dr)
        docs = docs_body if isinstance(docs_body, list) else docs_body.get("items") or docs_body.get("documents") or []
        assert len(docs) >= 4, f"Expected >=4 KYC docs created server-side, got {len(docs)}: {docs_body}"
        tags = {d.get("tag") for d in docs if isinstance(d, dict)}
        assert "KYC" in tags, f"Document tag should be KYC, got tags={tags}"


# ─── Dashboard tests ───────────────────────────────────────────────────────
class TestPartnerDashboard:
    def test_home_seeded_partner(self, s, partner_token):
        r = s.get(f"{API}/partner-dashboard/home", headers=auth(partner_token), timeout=15)
        assert r.status_code == 200, r.text
        body = _unwrap(r)
        assert body["partner"]["partnerCode"] == "CRD-PA00001"
        assert body["partner"]["tier"] == "GOLD"
        assert body["partner"]["kycStatus"] == "VERIFIED"
        k = body["kpis"]
        for key in ("totalLeads", "conversions", "conversionRate",
                    "totalCommissionEarned", "commissionPaid", "commissionPending",
                    "rank", "totalPartners"):
            assert key in k, f"Missing kpi {key}: {k}"
        assert k["totalLeads"] >= 7, f"Expected >=7 leads, got {k['totalLeads']}"
        assert k["rank"] == 1

    def test_earnings_summary_and_ratecard(self, s, partner_token):
        r = s.get(f"{API}/partner-dashboard/earnings", headers=auth(partner_token), timeout=15)
        assert r.status_code == 200, r.text
        body = _unwrap(r)
        for f in ("total", "paid", "approved", "pending", "reversed"):
            assert f in body["summary"], f"summary missing {f}"
        assert isinstance(body["monthly"], list)
        assert isinstance(body["recent"], list)
        rate_card = body["rateCard"]
        assert isinstance(rate_card, list)
        assert len(rate_card) == 11, f"Expected 11 rate-card entries, got {len(rate_card)}"
        # Find PERSONAL_LOAN
        pl = next((r for r in rate_card if r.get("loanType") == "PERSONAL_LOAN"), None)
        assert pl is not None, "PERSONAL_LOAN rate-card missing"
        assert float(pl["payoutPct"]) == 1.2, f"PERSONAL_LOAN payoutPct expected 1.2 got {pl['payoutPct']}"
        cc = next((r for r in rate_card if r.get("loanType") == "CREDIT_CARD"), None)
        assert cc is not None
        assert cc["ruleType"] == "FLAT", f"CREDIT_CARD ruleType expected FLAT got {cc['ruleType']}"
        assert float(cc["flatAmount"]) == 1500, f"CREDIT_CARD flatAmount expected 1500 got {cc['flatAmount']}"

    @pytest.mark.parametrize("metric", ["disbursed", "leads", "commission"])
    def test_leaderboard(self, s, partner_token, metric):
        r = s.get(
            f"{API}/partner-dashboard/leaderboard",
            params={"metric": metric},
            headers=auth(partner_token),
            timeout=15,
        )
        assert r.status_code == 200, r.text
        body = _unwrap(r)
        assert isinstance(body.get("top"), list), f"top missing for metric {metric}"
        assert "me" in body, f"me missing for metric {metric}"
        # me row should have isMe true and current partner's partnerCode
        if body["me"]:
            assert body["me"].get("isMe") is True
            assert body["me"]["partnerCode"] == "CRD-PA00001"
        # top rows shape
        if body["top"]:
            first = body["top"][0]
            for f in ("rank", "partnerId", "partnerCode", "businessName", "tier", "value", "isMe"):
                assert f in first, f"leaderboard row missing {f}"

    def test_documents_endpoint(self, s, partner_token):
        r = s.get(f"{API}/partner-dashboard/documents", headers=auth(partner_token), timeout=15)
        assert r.status_code == 200, r.text
        body = _unwrap(r)
        # Either list or dict with items
        assert isinstance(body, (list, dict))

    def test_dashboard_requires_auth(self, s):
        r = s.get(f"{API}/partner-dashboard/home", timeout=15)
        assert r.status_code in (401, 403), r.status_code


# ─── Commission Rules tests ────────────────────────────────────────────────
class TestCommissionRules:
    def test_partner_can_list_rules(self, s, partner_token):
        r = s.get(f"{API}/commission-rules", headers=auth(partner_token), timeout=15)
        assert r.status_code == 200, r.text
        body = _unwrap(r)
        assert isinstance(body, list)
        assert len(body) == 11, f"Expected 11 rules, got {len(body)}"

    def test_partner_cannot_upsert_rule(self, s, partner_token):
        r = s.put(
            f"{API}/commission-rules/PERSONAL_LOAN",
            headers=auth(partner_token),
            json={"ruleType": "PERCENT", "payoutPct": 2.5, "active": True},
            timeout=15,
        )
        assert r.status_code == 403, f"PARTNER should be forbidden, got {r.status_code}: {r.text}"

    def test_admin_upsert_and_revert(self, s, admin_token):
        # Update
        r = s.put(
            f"{API}/commission-rules/PERSONAL_LOAN",
            headers=auth(admin_token),
            json={"ruleType": "PERCENT", "payoutPct": 2.5, "active": True},
            timeout=15,
        )
        assert r.status_code == 200, r.text
        # Verify
        lr = _unwrap(s.get(f"{API}/commission-rules", headers=auth(admin_token), timeout=15))
        pl = next(x for x in lr if x.get("loanType") == "PERSONAL_LOAN")
        assert float(pl["payoutPct"]) == 2.5, f"Expected 2.5 after update, got {pl['payoutPct']}"
        # Revert to seed (1.2) so downstream tests/ratecard test still passes on re-run
        rv = s.put(
            f"{API}/commission-rules/PERSONAL_LOAN",
            headers=auth(admin_token),
            json={"ruleType": "PERCENT", "payoutPct": 1.2, "active": True},
            timeout=15,
        )
        assert rv.status_code == 200, rv.text


# ─── Deprecated registration ───────────────────────────────────────────────
class TestDeprecatedPartnerRegister:
    def test_register_partner_returns_400_with_redirect(self, s):
        r = s.post(
            f"{API}/auth/register",
            json={
                "email": f"TEST_reg_{uuid.uuid4().hex[:6]}@credupe.test",
                "password": "Test@1234",
                "role": "PARTNER",
                "fullName": "T",
            },
            timeout=15,
        )
        assert r.status_code == 400, f"Expected 400, got {r.status_code}: {r.text}"
        assert "partner-onboarding/start" in r.text.lower() or "/partner-onboarding/start" in r.text
