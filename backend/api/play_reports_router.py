"""Play Store requirements (5 Dec 2026).

1. POST /api/chat/report            — a signed-in user reports one AI answer
   (Play "AI-generated content" policy: users must be able to flag it).
   GET  /api/admin/chat-reports     — admin list (X-Admin-Key).
2. POST /api/account/deletion-request — public web form on /delete-account
   (Play "Account deletion" policy: a web way to ask for deletion). The reply
   is identical whether or not an account exists, so the form cannot be used
   to find out who is registered.

The user's question is stored with a report ONLY when they tick
"Include my question" (off by default).
"""
import re
import uuid
from datetime import datetime, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field

from dependencies import check_admin_key, current_user, db, logger
from services.login_guard import client_ip

router = APIRouter()

REPORTS = "chat_answer_reports"
DELETION_REQUESTS = "account_deletion_requests"

REPORT_HOURLY_LIMIT = 10          # per user
DELETION_IP_HOURLY_LIMIT = 5      # per network
DELETION_CONTACT_DAILY_LIMIT = 3  # per email / phone

REASONS = ("wrong_legal_info", "harmful_or_unsafe", "offensive", "other")

EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
PHONE_RE = re.compile(r"^\+?\d{10,15}$")

DELETION_RESPONSE = {
    "received": True,
    "message": "Thanks. If this matches a DHARA account, our team will delete it and "
               "everything linked to it within 30 days.",
}


async def _bump(key: dict, limit: int) -> bool:
    """Count one use in db.usage_daily (same store as the other throttles).
    Returns True when the limit is now exceeded."""
    doc = await db.usage_daily.find_one_and_update(
        key, {"$inc": {"count": 1}}, upsert=True, return_document=True,
    )
    return int(doc.get("count", 0)) > limit


def _now() -> datetime:
    return datetime.now(timezone.utc)


# ── 1. Report an AI answer ──────────────────────────────────────────────────

class ChatReportIn(BaseModel):
    message_id: str = Field(..., min_length=1, max_length=100)
    answer: str = Field(..., min_length=1, max_length=20000)
    reason: Literal["wrong_legal_info", "harmful_or_unsafe", "offensive", "other"]
    note: str = Field("", max_length=500)
    include_question: bool = False
    question: Optional[str] = Field(None, max_length=4000)
    app_version: str = Field("", max_length=32)


@router.post("/chat/report")
async def report_answer(body: ChatReportIn, user: dict = Depends(current_user)):
    now = _now()
    if await _bump(
        {"scope": "chat_report", "day": now.strftime("%Y-%m-%d"),
         "hour": now.strftime("%Y-%m-%dT%H"), "user_id": user["id"]},
        REPORT_HOURLY_LIMIT,
    ):
        raise HTTPException(429, "You have sent a lot of reports this hour. Please try again later.")

    doc = {
        "id": str(uuid.uuid4()),
        "message_id": body.message_id,
        "answer": body.answer,
        "reason": body.reason,
        "note": body.note.strip(),
        "app_version": body.app_version,
        "created_at": now.isoformat(),
        "user_id": user["id"],
        "status": "new",
    }
    # Only with explicit consent (box is unticked by default in the app).
    if body.include_question and body.question:
        doc["question"] = body.question
    await db[REPORTS].insert_one(dict(doc))
    logger.info("[chat_report] %s reason=%s", doc["id"], doc["reason"])
    return {"id": doc["id"], "message": "Thanks - our team will review this answer."}


@router.get("/admin/chat-reports")
async def list_answer_reports(
    reason: Optional[str] = None,
    limit: int = 200,
    x_admin_key: Optional[str] = Header(None),
):
    check_admin_key(x_admin_key)
    query: dict = {}
    if reason:
        if reason not in REASONS:
            raise HTTPException(400, f"reason must be one of: {', '.join(REASONS)}")
        query["reason"] = reason
    cursor = db[REPORTS].find(query, {"_id": 0}).sort("created_at", -1).limit(max(1, min(limit, 1000)))
    items = await cursor.to_list(length=1000)
    return {"count": len(items), "items": items}


# ── 2. Public account-deletion request ──────────────────────────────────────

class DeletionRequestIn(BaseModel):
    contact: str = Field(..., min_length=3, max_length=254)
    reason: str = Field("", max_length=500)


def _normalise_contact(raw: str) -> tuple[str, str]:
    value = raw.strip()
    if EMAIL_RE.match(value):
        return "email", value.lower()
    digits = re.sub(r"[\s\-()]", "", value)
    if PHONE_RE.match(digits):
        return "phone", digits
    raise HTTPException(400, "Please enter the email address or phone number on your account.")


@router.post("/account/deletion-request")
async def account_deletion_request(body: DeletionRequestIn, request: Request):
    kind, contact = _normalise_contact(body.contact)
    now = _now()
    ip = client_ip(request)  # real visitor IP from X-Forwarded-For; None = skip the IP limit
    day = now.strftime("%Y-%m-%d")
    if ip and await _bump({"scope": "deletion_request_ip", "day": day, "hour": now.strftime("%Y-%m-%dT%H"), "ip": ip},
                          DELETION_IP_HOURLY_LIMIT):
        raise HTTPException(429, "Too many requests from this network. Please try again later.")
    if await _bump({"scope": "deletion_request_contact", "day": day, "contact": contact},
                   DELETION_CONTACT_DAILY_LIMIT):
        raise HTTPException(429, "We already have a request for this. Please try again tomorrow.")

    user = await db.users.find_one({kind: contact}, {"id": 1})
    await db[DELETION_REQUESTS].insert_one({
        "id": str(uuid.uuid4()),
        "contact": contact,
        "contact_type": kind,
        "reason": body.reason.strip(),
        "matched_user_id": user.get("id") if user else None,  # internal only, never returned
        "status": "pending",
        "created_at": now.isoformat(),
    })
    return dict(DELETION_RESPONSE)
