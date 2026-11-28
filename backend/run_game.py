"""WINORWINS RUN giveaway game (frontend/public/run-game/index.html).

One record per Instagram username holding its best score. Players never read scores; the admin
(password in RUN_ADMIN_PASSWORD) sees the leaderboard, marks winners who met the conditions and
publishes their usernames. On top of the Firestore rules the game shipped with, the server
checks each score against the game's fixed running speed (see _run_secs).
"""
import math
import hmac
import logging
import os
import re
import time
from datetime import datetime, timedelta, timezone
from typing import List, Optional

from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import BaseModel, Field, StrictBool, StrictInt
from pymongo.errors import DuplicateKeyError

logger = logging.getLogger(__name__)

NICK_RE = re.compile(r"^[a-z0-9._]{1,30}$")
END_AT = datetime.fromisoformat(os.environ.get("RUN_END_AT", "2026-12-07T18:00:00+01:00"))
# A run started before the end may still be saved a little after it.
END_GRACE = timedelta(minutes=5)
ADMIN_PASSWORD = os.environ.get("RUN_ADMIN_PASSWORD")

# The game's speed in px/s is min(820, 330 + 12·t) and 40 px make a meter; an obstacle with at most
# 6 points of beans comes every 8.4 m at the least, so no run collects more than 0.75 points per meter.
SPEED_START, SPEED_GAIN, SPEED_MAX, PX_PER_M = 330, 12, 820, 40
POINTS_PER_M = 0.75
# The 3-2-1 countdown (2.1 s) and the fall after a hit (1.2 s) come on top of the running time.
RUN_OVERHEAD_S = 3.3

_hits: dict = {}


def _run_secs(meters: float) -> float:
    """Game seconds needed to run this far. Slow devices run the game slower, never faster."""
    t_max = (SPEED_MAX - SPEED_START) / SPEED_GAIN
    m_max = (SPEED_START * t_max + SPEED_GAIN / 2 * t_max**2) / PX_PER_M
    if meters <= m_max:
        a, b, c = SPEED_GAIN / 2, SPEED_START, -meters * PX_PER_M
        return (-b + math.sqrt(b * b - 4 * a * c)) / (2 * a)
    return t_max + (meters - m_max) * PX_PER_M / SPEED_MAX


def _suspicious(score: int, meters: int, secs: Optional[float]) -> bool:
    """For the admin: far more time passed than the run takes, or a share of beans few players reach."""
    if secs is not None and secs > 2 * (_run_secs(meters) + RUN_OVERHEAD_S) + 20:
        return True
    return meters >= 100 and score > 0.5 * meters


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    return forwarded.split(",")[0].strip() if forwarded else (request.client.host if request.client else "unknown")


def _limit(bucket: str, request: Request, limit: int, window: int) -> None:
    key = (bucket, _client_ip(request))
    now = time.time()
    hits = [t for t in _hits.get(key, []) if now - t < window]
    if len(hits) >= limit:
        raise HTTPException(status_code=429, detail="too_many_requests")
    hits.append(now)
    _hits[key] = hits


def _nick(value: str) -> str:
    nick = value.strip().lstrip("@").lower()
    if not NICK_RE.match(nick):
        raise HTTPException(status_code=422, detail="invalid_nick")
    return nick


def _utc(dt: datetime) -> datetime:
    # Mongo hands datetimes back without a time zone; they are stored in UTC.
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _ms(dt) -> int:
    return int(_utc(dt).timestamp() * 1000) if dt else 0


class StartInput(BaseModel):
    nick: str = Field(max_length=40)


class ScoreInput(BaseModel):
    nick: str = Field(max_length=40)
    score: StrictInt = Field(ge=0)
    meters: StrictInt = Field(ge=0)


class VerifyInput(BaseModel):
    nick: str = Field(max_length=40)
    verified: StrictBool


class WinnersInput(BaseModel):
    list: List[str] = Field(max_length=10)


def build_router(db) -> APIRouter:
    router = APIRouter(prefix="/run")
    starts, scores, public = db.run_starts, db.run_scores, db.run_public

    def require_admin(request: Request, password: Optional[str]) -> None:
        if not ADMIN_PASSWORD:
            raise HTTPException(status_code=503, detail="admin_not_configured")
        if not password or not hmac.compare_digest(password.encode(), ADMIN_PASSWORD.encode()):
            _limit("admin_fail", request, 10, 900)
            raise HTTPException(status_code=401, detail="wrong_password")

    @router.post("/start")
    async def start(input: StartInput, request: Request):
        # Generous: players on one mobile network can share an address.
        _limit("start", request, 120, 60)
        nick = _nick(input.nick)
        now = datetime.now(timezone.utc)
        if now > END_AT:
            raise HTTPException(status_code=409, detail="ended")
        await starts.update_one({"_id": nick}, {"$set": {"at": now}}, upsert=True)
        return {"status": "ok"}

    @router.post("/score")
    async def score(input: ScoreInput, request: Request):
        _limit("score", request, 120, 60)
        nick = _nick(input.nick)
        now = datetime.now(timezone.utc)
        started = await starts.find_one({"_id": nick})
        if not started:
            raise HTTPException(status_code=409, detail="not_started")
        started_at = _utc(started["at"])
        if started_at > END_AT or now > END_AT + END_GRACE:
            raise HTTPException(status_code=409, detail="ended")
        # A real run takes at least the countdown, the running time for its distance and the fall; the request
        # for the start is answered before the countdown begins, so network delays only add to this.
        secs = (now - started_at).total_seconds()
        if secs < _run_secs(input.meters) + RUN_OVERHEAD_S - 1.3 or input.score > 10 + POINTS_PER_M * input.meters:
            logger.warning("run: implausible score for %s: %s pts, %s m after %.1f s", nick, input.score, input.meters, secs)
            raise HTTPException(status_code=422, detail="implausible")

        doc = {"score": input.score, "meters": input.meters, "secs": round(secs, 1), "createdAt": now}
        result = await scores.update_one({"_id": nick, "score": {"$lt": input.score}}, {"$set": doc})
        if result.matched_count:
            return {"improved": True}
        try:
            await scores.insert_one({"_id": nick, "verified": False, **doc})
            return {"improved": True}
        except DuplicateKeyError:
            # An equal or better score is already saved.
            return {"improved": False}

    @router.get("/winners")
    async def winners():
        doc = await public.find_one({"_id": "winners"})
        return {"list": (doc or {}).get("list", [])}

    @router.post("/admin/login")
    async def admin_login(request: Request, x_admin_password: Optional[str] = Header(default=None)):
        require_admin(request, x_admin_password)
        return {"status": "ok"}

    @router.get("/admin/scores")
    async def admin_scores(request: Request, x_admin_password: Optional[str] = Header(default=None)):
        require_admin(request, x_admin_password)
        rows = [
            {
                "nick": d["_id"],
                "score": d["score"],
                "meters": d.get("meters", 0),
                "verified": bool(d.get("verified")),
                "createdAt": _ms(d.get("createdAt")),
                "suspicious": _suspicious(d["score"], d.get("meters", 0), d.get("secs")),
            }
            async for d in scores.find({})
        ]
        # Ranking from the rules: points, then the shorter distance, then whoever got there first.
        rows.sort(key=lambda r: (-r["score"], r["meters"], r["createdAt"]))
        return {"rows": rows}

    @router.post("/admin/verify")
    async def admin_verify(input: VerifyInput, request: Request, x_admin_password: Optional[str] = Header(default=None)):
        require_admin(request, x_admin_password)
        result = await scores.update_one({"_id": _nick(input.nick)}, {"$set": {"verified": input.verified}})
        if not result.matched_count:
            raise HTTPException(status_code=404, detail="not_found")
        return {"status": "ok"}

    @router.delete("/admin/players/{nick}")
    async def admin_delete(nick: str, request: Request, x_admin_password: Optional[str] = Header(default=None)):
        require_admin(request, x_admin_password)
        nick = _nick(nick)
        await scores.delete_one({"_id": nick})
        await starts.delete_one({"_id": nick})
        return {"status": "ok"}

    @router.post("/admin/winners")
    async def admin_winners(input: WinnersInput, request: Request, x_admin_password: Optional[str] = Header(default=None)):
        require_admin(request, x_admin_password)
        names = [_nick(n) for n in input.list]
        await public.update_one({"_id": "winners"}, {"$set": {"list": names, "at": datetime.now(timezone.utc)}}, upsert=True)
        return {"status": "ok"}

    return router
