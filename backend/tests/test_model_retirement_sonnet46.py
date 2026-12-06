# Regression: Ask DHARA chat answers after switching retired claude-sonnet-4-5-20250929 -> claude-sonnet-4-6
import json
import os
import uuid

import pytest
import requests

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", os.environ.get("EXPO_BACKEND_URL", "")).rstrip("/")
EMAIL = "voicetest2026@example.com"
PASSWORD = "TestPass123!"
FAIL_TEXT = "Something went wrong"


@pytest.fixture(scope="module")
def token():
    r = requests.post(f"{BASE_URL}/api/auth/login", json={"email": EMAIL, "password": PASSWORD}, timeout=30)
    if r.status_code != 200:
        pytest.skip(f"login failed {r.status_code}")
    return r.json()["token"]


def _stream(token, message, session_id=None):
    """POST /api/chat/stream and collect SSE events."""
    body = {"message": message, "language": "en", "language_name": "English", "mode": "basic"}
    if session_id:
        body["session_id"] = session_id
    r = requests.post(f"{BASE_URL}/api/chat/stream", json=body,
                      headers={"Authorization": f"Bearer {token}"}, stream=True, timeout=180)
    assert r.status_code == 200, r.text[:300]
    events, text = [], ""
    for line in r.iter_lines(decode_unicode=True):
        if not line or not line.startswith("data:"):
            continue
        payload = line[5:].strip()
        try:
            ev = json.loads(payload)
        except Exception:
            continue
        events.append(ev)
    return events


def _answer_text(events):
    parts = []
    for ev in events:
        for k in ("delta", "content", "text", "answer", "token"):
            v = ev.get(k)
            if isinstance(v, str):
                parts.append(v)
    return "".join(parts)


# Ask DHARA chat stream – varied questions + follow-up in same session
class TestChatStream:
    session_id = None

    @pytest.mark.parametrize("q", [
        "Can police force me to visit the station as a woman?",
        "My cheque bounced, what can I do legally?",
        "I lost money in an online UPI cyber fraud, what should I do?",
    ])
    def test_answers_arrive(self, token, q):
        events = _stream(token, q)
        txt = _answer_text(events)
        print(q, "| event types:", sorted({e.get("type") for e in events}), "| len:", len(txt))
        assert not any(e.get("type") == "error" for e in events), [e for e in events if e.get("type") == "error"]
        assert FAIL_TEXT not in txt
        assert len(txt) > 150, f"answer too short: {txt[:300]}"
        sid = next((e.get("session_id") for e in events if e.get("session_id")), None)
        if sid and TestChatStream.session_id is None:
            TestChatStream.session_id = sid

    def test_followup_same_session(self, token):
        if not TestChatStream.session_id:
            pytest.skip("no session id returned")
        events = _stream(token, "What if they come to my house at night instead?", TestChatStream.session_id)
        txt = _answer_text(events)
        assert not any(e.get("type") == "error" for e in events)
        assert FAIL_TEXT not in txt and len(txt) > 100


# Follow-up chip generator endpoints (chat_router + fir_router stub using sonnet-4-6)
class TestFollowupChips:
    @pytest.mark.parametrize("path", ["/api/chat/followup", "/api/chat/followup_fir_stub"])
    def test_followup_chips(self, token, path):
        r = requests.post(f"{BASE_URL}{path}", json={
            "message": "My cheque bounced",
            "answer": "Under Section 138 of the Negotiable Instruments Act you can send a legal notice within 30 days...",
        }, headers={"Authorization": f"Bearer {token}"}, timeout=90)
        assert r.status_code == 200, r.text[:300]
        qs = r.json().get("questions")
        print(path, qs)
        assert isinstance(qs, list) and len(qs) >= 1


# Report an AI answer – stored without question when include_question=false
class TestReportAnswer:
    def test_report_without_question(self, token):
        r = requests.post(f"{BASE_URL}/api/chat/report", json={
            "message_id": f"TEST_{uuid.uuid4().hex[:8]}", "answer": "TEST_answer text",
            "reason": "other", "note": "TEST_ api check", "include_question": False,
            "question": "should not be stored",
        }, headers={"Authorization": f"Bearer {token}"}, timeout=30)
        assert r.status_code == 200, r.text
        rid = r.json()["id"]
        from pymongo import MongoClient
        from dotenv import dotenv_values
        env = dotenv_values("/app/backend/.env")
        db = MongoClient(env["MONGO_URL"])[env["DB_NAME"]]
        doc = db.chat_answer_reports.find_one({"id": rid})
        assert doc is not None
        assert "question" not in doc
        db.chat_answer_reports.delete_one({"id": rid})
