"""Play Store blockers (5 Dec) — regression against PUBLIC preview URL.

Run: EXPO_PUBLIC_BACKEND_URL=<public> ADMIN_KEY=... MONGO_URL=... DB_NAME=... pytest this_file
Cleans up only the docs it created (report ids, deletion-request docs by contact+timestamp)
and the usage_daily rate-limit counters it bumped.
"""
import os
import time
import uuid
from datetime import datetime, timezone

import pytest
import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")
API = f"{BASE}/api"
ADMIN_KEY = os.environ["ADMIN_KEY"]
EMAIL, PASSWORD = "voicetest2026@example.com", "TestPass123!"
START_ISO = datetime.now(timezone.utc).isoformat()
CREATED_REPORT_IDS: list = []
TEST_UNKNOWN_EMAIL = f"test_unknown_{uuid.uuid4().hex[:8]}@example.com"


@pytest.fixture(scope="module")
def mdb():
    c = MongoClient(os.environ["MONGO_URL"])
    yield c[os.environ["DB_NAME"]]
    c.close()


@pytest.fixture(scope="module")
def auth(mdb):
    r = requests.post(f"{API}/auth/login", json={"email": EMAIL, "password": PASSWORD}, timeout=30)
    if r.status_code != 200:
        pytest.skip(f"login failed {r.status_code} {r.text[:200]}")
    body = r.json()
    tok = body.get("token") or body.get("access_token")
    uid = (body.get("user") or {}).get("id")
    # start from a clean hourly counter for this user (preview DB)
    mdb.usage_daily.delete_many({"scope": "chat_report", "user_id": uid})
    yield {"h": {"Authorization": f"Bearer {tok}"}, "uid": uid}
    # teardown: only what we created
    if CREATED_REPORT_IDS:
        mdb.chat_answer_reports.delete_many({"id": {"$in": CREATED_REPORT_IDS}})
    mdb.usage_daily.delete_many({"scope": "chat_report", "user_id": uid})
    mdb.account_deletion_requests.delete_many(
        {"contact": {"$in": [EMAIL, TEST_UNKNOWN_EMAIL]}, "created_at": {"$gte": START_ISO}})
    mdb.usage_daily.delete_many({"scope": "deletion_request_contact", "contact": {"$in": [EMAIL, TEST_UNKNOWN_EMAIL]}})
    mdb.usage_daily.delete_many({"scope": "deletion_request_ip", "day": datetime.now(timezone.utc).strftime("%Y-%m-%d")})


def _admin_get(rid):
    r = requests.get(f"{API}/admin/chat-reports", headers={"X-Admin-Key": ADMIN_KEY}, timeout=30)
    assert r.status_code == 200, r.text
    items = r.json()["items"]
    assert all("_id" not in i for i in items)
    return next((i for i in items if i["id"] == rid), None)


def _report(h, **over):
    payload = {"message_id": f"TEST_msg_{uuid.uuid4().hex[:6]}", "answer": "TEST_answer text",
               "reason": "wrong_legal_info", "note": "TEST_note", "include_question": False,
               "question": "TEST_secret question", "app_version": "1.0.0"}
    payload.update(over)
    r = requests.post(f"{API}/chat/report", json=payload, headers=h, timeout=30)
    if r.status_code == 200:
        CREATED_REPORT_IDS.append(r.json()["id"])
    return r, payload


# --- chat report ---
def test_report_requires_auth():
    r = requests.post(f"{API}/chat/report", json={"message_id": "x", "answer": "y", "reason": "other"}, timeout=30)
    assert r.status_code == 401, r.text


def test_report_unticked_no_question_stored(auth):
    r, p = _report(auth["h"])
    assert r.status_code == 200, r.text
    assert r.json()["message"] == "Thanks - our team will review this answer."
    doc = _admin_get(r.json()["id"])
    assert doc and "question" not in doc
    for k in ("answer", "reason", "note", "message_id", "app_version"):
        assert doc[k] == p[k]
    assert doc["user_id"] == auth["uid"]


def test_report_ticked_question_stored(auth):
    r, p = _report(auth["h"], include_question=True, reason="harmful_or_unsafe")
    assert r.status_code == 200, r.text
    doc = _admin_get(r.json()["id"])
    assert doc["question"] == p["question"] and doc["reason"] == "harmful_or_unsafe"


def test_report_validation(auth):
    assert _report(auth["h"], reason="spam")[0].status_code == 422
    assert _report(auth["h"], note="x" * 501)[0].status_code == 422


def test_admin_requires_key_and_filter():
    assert requests.get(f"{API}/admin/chat-reports", timeout=30).status_code == 401
    assert requests.get(f"{API}/admin/chat-reports", headers={"X-Admin-Key": "bad"}, timeout=30).status_code == 401
    r = requests.get(f"{API}/admin/chat-reports?reason=bogus", headers={"X-Admin-Key": ADMIN_KEY}, timeout=30)
    assert r.status_code == 400
    r = requests.get(f"{API}/admin/chat-reports?reason=offensive", headers={"X-Admin-Key": ADMIN_KEY}, timeout=30)
    assert r.status_code == 200 and all(i["reason"] == "offensive" for i in r.json()["items"])


def test_report_rate_limit_11th_is_429(auth, mdb):
    # 2 successful already (validation 422s do not count) -> send 8 more = 10, then 11th -> 429
    codes = [_report(auth["h"], reason="other")[0].status_code for _ in range(8)]
    assert codes == [200] * 8, codes
    r, _ = _report(auth["h"], reason="offensive")
    assert r.status_code == 429, r.text


# --- deletion request (public) ---
def test_deletion_request_identical_for_known_and_unknown():
    a = requests.post(f"{API}/account/deletion-request", json={"contact": EMAIL, "reason": "TEST_"}, timeout=30)
    b = requests.post(f"{API}/account/deletion-request", json={"contact": TEST_UNKNOWN_EMAIL}, timeout=30)
    assert a.status_code == 200 and b.status_code == 200, (a.text, b.text)
    assert a.json() == b.json()
    assert "30 days" in a.json()["message"]


def test_deletion_request_invalid_contact():
    r = requests.post(f"{API}/account/deletion-request", json={"contact": "not-a-contact"}, timeout=30)
    assert r.status_code == 400
    assert "email address or phone number" in r.json()["detail"]


def test_deletion_request_matched_user_internal(mdb, auth):
    doc = mdb.account_deletion_requests.find_one({"contact": EMAIL, "created_at": {"$gte": START_ISO}})
    assert doc and doc["matched_user_id"] == auth["uid"]
    doc2 = mdb.account_deletion_requests.find_one({"contact": TEST_UNKNOWN_EMAIL})
    assert doc2 and doc2["matched_user_id"] is None


# --- assetlinks ---
def test_assetlinks():
    r = requests.get(f"{BASE}/.well-known/assetlinks.json", timeout=30)
    assert r.status_code == 200, r.status_code
    data = r.json()
    t = data[0]["target"]
    assert t["package_name"] == "in.askdhara.app"
    assert t["sha256_cert_fingerprints"] == ["REPLACE_WITH_PLAY_APP_SIGNING_SHA256"]
    print("content-type:", r.headers.get("content-type"))
