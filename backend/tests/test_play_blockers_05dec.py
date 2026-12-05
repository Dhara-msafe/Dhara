"""Play Store blockers (5 Dec 2026): report an AI answer + public deletion request.

Runs against the isolated QA backend (tests/qa/run_isolated.sh), like the
other HTTP suites. Checks:
  - /api/chat/report needs a signed-in user
  - it is limited to 10 reports per hour per user
  - the user's question is NOT stored unless include_question is true
  - /api/admin/chat-reports needs the admin key
  - /api/account/deletion-request gives the same reply for a registered
    account and an unknown one
"""
import os
import time

import pytest
import requests
from pymongo import MongoClient

BASE = os.environ.get("EXPO_PUBLIC_BACKEND_URL", "http://127.0.0.1:8002").rstrip("/")
API = f"{BASE}/api"
ADMIN_KEY = os.environ.get("ADMIN_KEY", "")


@pytest.fixture(scope="module")
def mdb():
    client = MongoClient(os.environ["MONGO_URL"])
    yield client[os.environ["DB_NAME"]]
    client.close()


def _register():
    uniq = int(time.time() * 1000)
    email = f"TEST_play_{uniq}@gandhikar.in"
    r = requests.post(f"{API}/auth/register", json={
        "email": email, "password": "Test1234!", "name": "Play Tester",
        "phone": f"+9198772{uniq % 100000:05d}",
        "terms_accepted": True, "terms_version": "1.0",
    }, timeout=30)
    assert r.status_code == 200, r.text
    body = r.json()
    return body["token"], body["user"]["id"], email


@pytest.fixture
def auth():
    token, uid, email = _register()
    return {"Authorization": f"Bearer {token}"}, uid, email


def _report(headers, **over):
    payload = {
        "message_id": "m-1", "answer": "Section 420 IPC applies.",
        "reason": "wrong_legal_info", "note": "outdated",
        "question": "My landlord cheated me", "app_version": "1.0.0",
    }
    payload.update(over)
    return requests.post(f"{API}/chat/report", json=payload, headers=headers, timeout=30)


def test_report_requires_login():
    assert _report({}).status_code == 401


def test_question_not_stored_by_default(auth, mdb):
    headers, uid, _ = auth
    r = _report(headers)
    assert r.status_code == 200, r.text
    assert r.json()["message"] == "Thanks - our team will review this answer."
    doc = mdb.chat_answer_reports.find_one({"id": r.json()["id"]})
    assert doc["user_id"] == uid and doc["reason"] == "wrong_legal_info"
    assert doc["answer"] == "Section 420 IPC applies." and doc["app_version"] == "1.0.0"
    assert "question" not in doc


def test_question_stored_only_when_ticked(auth, mdb):
    headers, _, _ = auth
    r = _report(headers, include_question=True)
    assert r.status_code == 200, r.text
    assert mdb.chat_answer_reports.find_one({"id": r.json()["id"]})["question"] == "My landlord cheated me"


def test_bad_reason_and_long_note_rejected(auth):
    headers, _, _ = auth
    assert _report(headers, reason="spam").status_code == 422
    assert _report(headers, note="x" * 501).status_code == 422


def test_rate_limit_10_per_hour(auth):
    headers, _, _ = auth
    codes = [_report(headers, message_id=f"m-{i}").status_code for i in range(11)]
    assert codes[:10] == [200] * 10 and codes[10] == 429


def test_admin_list_needs_key(auth):
    headers, _, _ = auth
    _report(headers, message_id="m-admin")
    assert requests.get(f"{API}/admin/chat-reports", timeout=30).status_code in (401, 503)
    if ADMIN_KEY:
        r = requests.get(f"{API}/admin/chat-reports", headers={"X-Admin-Key": ADMIN_KEY}, timeout=30)
        assert r.status_code == 200 and r.json()["count"] >= 1
        assert any(i["message_id"] == "m-admin" for i in r.json()["items"])


def test_deletion_request_same_reply_for_known_and_unknown(auth, mdb):
    mdb.usage_daily.delete_many({"scope": "deletion_request_ip"})
    _, uid, email = auth
    xff = {"X-Forwarded-For": "203.0.113.7"}
    known = requests.post(f"{API}/account/deletion-request", json={"contact": email, "reason": "leaving"}, headers=xff, timeout=30)
    unknown = requests.post(f"{API}/account/deletion-request",
                            json={"contact": f"nobody_{int(time.time()*1000)}@example.org"}, headers=xff, timeout=30)
    assert known.status_code == unknown.status_code == 200
    assert known.json() == unknown.json()
    stored = mdb.account_deletion_requests.find_one({"contact": email.lower()})
    assert stored and stored["matched_user_id"] == uid and stored["status"] == "pending"


def test_deletion_request_validates_and_rate_limits(mdb):
    mdb.usage_daily.delete_many({"scope": "deletion_request_ip"})
    assert requests.post(f"{API}/account/deletion-request", json={"contact": "not a contact"}, timeout=30).status_code == 400
    phone = f"+91987{int(time.time()*1000) % 10000000:07d}"
    codes = [requests.post(f"{API}/account/deletion-request", json={"contact": phone}, timeout=30).status_code
             for _ in range(4)]
    assert codes[:3] == [200] * 3 and codes[3] == 429
    # Per-network limit uses the real visitor IP (X-Forwarded-For), 5 per hour.
    xff = {"X-Forwarded-For": f"198.51.100.{int(time.time()) % 250}"}
    ip_codes = [requests.post(f"{API}/account/deletion-request", headers=xff,
                              json={"contact": f"ip_{i}_{int(time.time()*1000)}@example.org"}, timeout=30).status_code
                for i in range(6)]
    assert ip_codes[:5] == [200] * 5 and ip_codes[5] == 429
    mdb.usage_daily.delete_many({"scope": "deletion_request_ip"})
