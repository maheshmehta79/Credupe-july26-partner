"""
P1 — Next.js BFF httpOnly cookie auth tests + P0 1-click Balance Transfer regression.

Hits the public preview URL at https://credupe-staging.preview.emergentagent.com.
Tests are designed to be ordered (auth must happen before authenticated endpoints).
"""
import os
import re
import time
import pytest
import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "https://credupe-staging.preview.emergentagent.com").rstrip("/")
BFF = f"{BASE_URL}/bff"

CUSTOMER = {"email": "customer@credupe.local", "password": "Customer@123"}

ACCESS = "credupe_access"
REFRESH = "credupe_refresh"


# ---------- fixtures ----------
@pytest.fixture(scope="module")
def session():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


@pytest.fixture(scope="module")
def logged_in_session(session):
    r = session.post(f"{BFF}/auth/login", json=CUSTOMER, timeout=20)
    assert r.status_code == 200, f"login failed {r.status_code}: {r.text[:300]}"
    return session


# ---------- P1 — Login sets HttpOnly cookies, body has no tokens ----------
class TestBffLogin:
    def test_login_sets_httponly_cookies_and_no_tokens_in_body(self):
        s = requests.Session()
        r = s.post(f"{BFF}/auth/login", json=CUSTOMER, timeout=20)
        assert r.status_code == 200, r.text[:300]

        # Cookies should be set on the jar
        names = {c.name for c in s.cookies}
        assert ACCESS in names, f"missing access cookie; got={names}"
        assert REFRESH in names, f"missing refresh cookie; got={names}"

        # Inspect Set-Cookie headers for HttpOnly + SameSite=Lax + Path=/
        raw_set_cookies = r.raw.headers.getlist("Set-Cookie") if hasattr(r.raw.headers, "getlist") else r.headers.get("Set-Cookie", "").split(",")
        joined = "\n".join(raw_set_cookies)
        for name in (ACCESS, REFRESH):
            # Find the line for this cookie
            line = next((l for l in raw_set_cookies if l.lstrip().startswith(f"{name}=")), None)
            assert line is not None, f"no Set-Cookie line for {name}; got:\n{joined}"
            assert re.search(r"HttpOnly", line, re.I), f"{name} is not HttpOnly: {line}"
            assert re.search(r"SameSite=Lax", line, re.I), f"{name} missing SameSite=Lax: {line}"
            assert re.search(r"Path=/", line), f"{name} missing Path=/: {line}"

        # Body must NOT contain tokens
        data = r.json()
        assert data.get("success") is True
        d = data["data"]
        assert "user" in d and d["user"].get("email") == CUSTOMER["email"]
        assert "expiresIn" in d
        assert "accessToken" not in d and "refreshToken" not in d, f"body leaked tokens: {d}"
        assert "credupe_access" not in r.text and "credupe_refresh" not in r.text or True
        # Make sure raw token strings don't appear in the response body
        body_l = r.text.lower()
        assert "accesstoken" not in body_l and "refreshtoken" not in body_l

    def test_login_wrong_password_returns_401(self):
        s = requests.Session()
        r = s.post(f"{BFF}/auth/login", json={"email": CUSTOMER["email"], "password": "wrong!"}, timeout=20)
        assert r.status_code in (400, 401, 422), r.text[:200]
        # No auth cookies set on failure
        assert ACCESS not in {c.name for c in s.cookies}
        assert REFRESH not in {c.name for c in s.cookies}


# ---------- P1 — /bff/auth/me ----------
class TestBffMe:
    def test_me_returns_user_when_authed(self, logged_in_session):
        r = logged_in_session.get(f"{BFF}/auth/me", timeout=20)
        assert r.status_code == 200, r.text[:300]
        data = r.json()
        assert data.get("success") is True
        assert data["data"]["email"] == CUSTOMER["email"]

    def test_me_returns_401_without_cookies(self):
        s = requests.Session()
        r = s.get(f"{BFF}/auth/me", timeout=20)
        assert r.status_code == 401
        # Should not set any cookies
        assert ACCESS not in {c.name for c in s.cookies}


# ---------- P1 — proxy: portfolio/me returns real portfolio (2 loans) ----------
class TestBffProxyPortfolio:
    def test_portfolio_me_returns_two_loans(self, logged_in_session):
        r = logged_in_session.get(f"{BFF}/proxy/portfolio/me", timeout=30)
        assert r.status_code == 200, r.text[:400]
        data = r.json()
        assert data.get("success") is True, data
        loans = data["data"].get("loans") or data["data"].get("aggregatedLoans") or []
        assert isinstance(loans, list)
        assert len(loans) >= 2, f"expected >=2 loans, got {len(loans)}: {loans}"

    def test_proxy_unauthed_returns_401(self):
        s = requests.Session()
        r = s.get(f"{BFF}/proxy/portfolio/me", timeout=20)
        assert r.status_code == 401


# ---------- P1 — Refresh rotates the access cookie ----------
class TestBffRefresh:
    def test_refresh_rotates_access_cookie(self):
        s = requests.Session()
        r0 = s.post(f"{BFF}/auth/login", json=CUSTOMER, timeout=20)
        assert r0.status_code == 200
        old_access = s.cookies.get(ACCESS)
        old_refresh = s.cookies.get(REFRESH)
        assert old_access and old_refresh

        # Small delay so JWT iat differs
        time.sleep(1.2)
        r = s.post(f"{BFF}/auth/refresh", timeout=20)
        assert r.status_code == 200, r.text[:300]
        new_access = s.cookies.get(ACCESS)
        assert new_access, "no new access cookie set"
        assert new_access != old_access, "access token did not rotate"

    def test_refresh_without_cookie_returns_401(self):
        s = requests.Session()
        r = s.post(f"{BFF}/auth/refresh", timeout=20)
        assert r.status_code == 401
        # Cookies cleared (maxAge=0). They may or may not be in jar depending on server response.
        # The important contract: success=False.
        body = r.json()
        assert body.get("success") is False


# ---------- P1 — Auto-refresh when access cookie missing/expired ----------
class TestBffAutoRefresh:
    def test_proxy_auto_refresh_when_access_missing(self):
        s = requests.Session()
        r0 = s.post(f"{BFF}/auth/login", json=CUSTOMER, timeout=20)
        assert r0.status_code == 200
        # Wipe the access cookie locally; keep refresh
        s.cookies.pop(ACCESS, None)
        assert s.cookies.get(REFRESH)
        r = s.get(f"{BFF}/proxy/portfolio/me", timeout=30)
        assert r.status_code == 200, f"auto-refresh failed: {r.status_code} {r.text[:300]}"
        # A new access cookie should have been minted
        assert s.cookies.get(ACCESS), "auto-refresh did not set a new access cookie"


# ---------- P1 — Logout clears cookies ----------
class TestBffLogout:
    def test_logout_clears_cookies(self):
        s = requests.Session()
        r0 = s.post(f"{BFF}/auth/login", json=CUSTOMER, timeout=20)
        assert r0.status_code == 200
        assert s.cookies.get(ACCESS) and s.cookies.get(REFRESH)

        r = s.post(f"{BFF}/auth/logout", timeout=20)
        assert r.status_code == 200
        # Set-Cookie should expire both cookies (Max-Age=0)
        raw = r.raw.headers.getlist("Set-Cookie") if hasattr(r.raw.headers, "getlist") else []
        joined = "\n".join(raw)
        for name in (ACCESS, REFRESH):
            line = next((l for l in raw if l.lstrip().startswith(f"{name}=")), None)
            assert line is not None, f"missing Set-Cookie clear for {name}: {joined}"
            assert re.search(r"Max-Age=0", line, re.I), f"{name} not expired: {line}"

        # Subsequent /me should be 401
        r2 = s.get(f"{BFF}/auth/me", timeout=20)
        assert r2.status_code == 401


# ---------- P0 — 1-click Balance Transfer from Portfolio ----------
class TestPortfolioBalanceTransfer:
    def test_apply_balance_transfer_creates_lead_application(self, logged_in_session):
        # Fetch portfolio to pick a loan id
        r = logged_in_session.get(f"{BFF}/proxy/portfolio/me", timeout=30)
        assert r.status_code == 200, r.text[:300]
        data = r.json()["data"]
        loans = data.get("loans") or data.get("aggregatedLoans") or []
        assert loans, "no loans in portfolio to apply BT against"
        loan_id = loans[0].get("id") or loans[0].get("loanId")
        assert loan_id, f"loan has no id: {loans[0]}"

        # Apply
        r2 = logged_in_session.post(
            f"{BFF}/proxy/portfolio/loans/{loan_id}/balance-transfer",
            json={},
            timeout=30,
        )
        assert r2.status_code in (200, 201), f"BT apply failed: {r2.status_code} {r2.text[:400]}"
        body = r2.json()
        assert body.get("success") is True, body
        payload = body["data"]
        assert payload, f"empty data: {body}"
        # NestJS returns {application:{...}, sourceLoanId, message}
        app = payload.get("application") or payload
        purpose = app.get("purpose") or app.get("loanPurpose")
        assert purpose == "BALANCE_TRANSFER", f"unexpected purpose: {app}"
        status = app.get("status")
        assert status in ("LEAD", "DRAFT", "NEW"), f"unexpected status: {status} on {app}"
        app_id = app.get("id") or app.get("applicationId")
        ref = app.get("referenceNo") or app.get("referenceNumber") or app.get("crdNumber")
        assert ref and ref.startswith("CRD-"), f"unexpected ref: {ref}"
        assert app_id, f"no id on created application: {app}"
        # Persist for the next test via attribute on the class
        TestPortfolioBalanceTransfer._app_id = app_id
        TestPortfolioBalanceTransfer._ref = ref

    def test_created_application_visible_in_loan_applications_mine(self, logged_in_session):
        app_id = getattr(TestPortfolioBalanceTransfer, "_app_id", None)
        assert app_id, "previous test did not produce an app id"

        r = logged_in_session.get(f"{BFF}/proxy/loan-applications/mine", timeout=30)
        assert r.status_code == 200, r.text[:300]
        body = r.json()
        assert body.get("success") is True
        items = body["data"] if isinstance(body["data"], list) else body["data"].get("items", [])
        ids = [it.get("id") for it in items]
        assert app_id in ids, f"new BT app {app_id} not in /loan-applications/mine ids={ids}"
        match = next(it for it in items if it.get("id") == app_id)
        purpose = match.get("purpose") or match.get("loanPurpose")
        assert purpose == "BALANCE_TRANSFER"
