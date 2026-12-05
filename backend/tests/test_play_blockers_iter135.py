"""Play Store blockers retest (iter135) — against PUBLIC preview URL.

Run: EXPO_PUBLIC_BACKEND_URL=<public> ADMIN_KEY=... MONGO_URL=... DB_NAME=... pytest this_file --noconftest
Cleanup is targeted: only the deletion-request docs/counters for the contacts and
X-Forwarded-For IPs this file used, and report ids it created.
"""
import os
import uuid
from datetime import datetime, timezone

import pytest
import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")
API = f"{BASE}/api"
EMAIL, PASSWORD = "voicetest2026@example.com", "TestPass123!"
RUN = uuid.uuid4().hex[:6]
IP_A = f"198.51.100.{int(RUN[:2], 16) % 200 + 10}"
IP_B = f"203.0.113.{int(RUN[2:4], 16) % 200 + 10}"
CONTACTS: list = []
REPORT_IDS: list = []


def _contact(tag):
    c = f"test_{tag}_{RUN}_{len(CONTACTS)}@example.com"
    CONTACTS.append(c)
    return c


@pytest.fixture(scope="module", autouse=True)
def mdb():
    c = MongoClient(os.environ["MONGO_URL"])
    d = c[os.environ["DB_NAME"]]
    yield d
    d.account_deletion_requests.delete_many({"contact": {"$in": CONTACTS}})
    d.usage_daily.delete_many({"scope": "deletion_request_contact", "contact": {"$in": CONTACTS}})
    d.usage_daily.delete_many({"scope": "deletion_request_ip", "ip": {"$in": [IP_A, IP_B, "203.0.113.250"]}})
    if REPORT_IDS:
        d.chat_answer_reports.delete_many({"id": {"$in": REPORT_IDS}})
    c.close()


def _dr(contact, ip=None):
    h = {"X-Forwarded-For": ip} if ip else {}
    return requests.post(f"{API}/account/deletion-request", json={"contact": contact}, headers=h, timeout=30)


# --- deletion-request per real-IP limit ---
def test_ip_limit_6th_same_xff_is_429():
    codes = [_dr(_contact("ipa"), IP_A).status_code for _ in range(6)]
    assert codes[:5] == [200] * 5, codes
    assert codes[5] == 429, codes


def test_ip_limit_counter_keyed_on_xff(mdb):
    doc = mdb.usage_daily.find_one({"scope": "deletion_request_ip", "ip": IP_A})
    assert doc and doc["count"] >= 6, doc


def test_different_xff_not_blocked():
    r = _dr(_contact("ipb"), IP_B)
    assert r.status_code == 200, r.text
    assert r.json()["received"] is True


def test_known_vs_unknown_identical(mdb):
    # use a fresh IP-B budget; known account email contact counter is cleaned via CONTACTS
    CONTACTS.append(EMAIL)
    r1 = _dr(EMAIL, IP_B)
    r2 = _dr(_contact("unk"), IP_B)
    assert r1.status_code == r2.status_code == 200, (r1.text, r2.text)
    assert r1.json() == r2.json()
    assert "matched_user_id" not in r1.text
    d = mdb.account_deletion_requests.find_one({"contact": EMAIL}, sort=[("created_at", -1)])
    assert d and d.get("matched_user_id")


def test_invalid_contact_400():
    r = _dr("not-a-contact", IP_B)
    assert r.status_code == 400


# --- quick regression: report stores no question by default ---
def test_report_default_no_question(mdb):
    lr = requests.post(f"{API}/auth/login", json={"email": EMAIL, "password": PASSWORD}, timeout=30)
    if lr.status_code != 200:
        pytest.skip("login failed")
    tok = lr.json().get("token") or lr.json().get("access_token")
    r = requests.post(f"{API}/chat/report", headers={"Authorization": f"Bearer {tok}"}, json={
        "message_id": f"TEST_msg_{RUN}", "answer": "TEST_answer", "reason": "other",
        "question": "TEST_secret q"}, timeout=30)
    assert r.status_code == 200, r.text
    rid = r.json()["id"]
    REPORT_IDS.append(rid)
    doc = mdb.chat_answer_reports.find_one({"id": rid})
    assert doc and "question" not in doc
