"""Async Clawby client for Money is Water — macro capital-flow data.

Thin wrapper over Clawby's /api/relay. Handles the two response envelopes
(`data` as a dict OR as a JSON string), a gentle rate limiter, retry/backoff,
and short per-call TTL caches so the aggregated endpoint stays cheap.
"""
import asyncio
import json
import os
import time

import httpx

BASE = os.environ.get("CLAWBY_BASE", "https://api.openclawby.com")
KEY = os.environ.get("CLAWBY_API_KEY", "")

_RATE_PER_SEC = 5.0
_min_gap = 1.0 / _RATE_PER_SEC
_last = [0.0]
_lock = asyncio.Lock()
_client = None
_calls = 0


def _http():
    global _client
    if _client is None:
        _client = httpx.AsyncClient(timeout=25.0, headers={"X-API-Key": KEY}, follow_redirects=True)
    return _client


def call_count():
    return _calls


async def _spaced():
    async with _lock:
        wait = _min_gap - (time.monotonic() - _last[0])
        if wait > 0:
            await asyncio.sleep(wait)
        _last[0] = time.monotonic()


def _repair_json(s):
    """Best-effort parse of a JSON string truncated mid-stream. Clawby caps relay
    payloads (~200k chars), so huge history series arrive cut off and unparseable.
    Trim to the last structurally complete point (a closed string or bracket),
    re-close the still-open brackets, and parse. Returns the value or None."""
    in_str = esc = False
    safe = -1                       # trim point: just past the last complete value
    for i, ch in enumerate(s):
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch in "]}":
            safe = i + 1            # a bracket always closes a complete value
        elif ch == ",":
            safe = i               # a comma always follows a complete value → trim before it
    if safe <= 0:
        return None
    t = s[:safe]
    stack, in_str, esc = [], False, False
    for ch in t:                    # rebuild the list of open brackets to close
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch == "[":
            stack.append("]")
        elif ch == "{":
            stack.append("}")
        elif ch in "]}" and stack:
            stack.pop()
    try:
        return json.loads(t + "".join(reversed(stack)))
    except (ValueError, TypeError):
        return None


def unwrap(d):
    """Return the innermost payload. Clawby wraps as {source,data,credits};
    `data` is sometimes a JSON string, sometimes {code,data}. Peel to the core."""
    x = d.get("data", d) if isinstance(d, dict) else d
    for _ in range(5):
        if isinstance(x, str):
            try:
                x = json.loads(x)
            except (ValueError, TypeError):
                x = _repair_json(x)     # salvage a truncated payload
                if x is None:
                    return None
        if isinstance(x, dict) and "data" in x and set(x) <= {"code", "data", "msg", "success", "message"}:
            x = x["data"]
            continue
        return x
    return x


async def relay(name, params=None, retries=3):
    """Call a relay interface → unwrapped payload (or None on failure)."""
    global _calls
    body = {"name": name, "params": params or {}}
    last_err = None
    for attempt in range(retries):
        await _spaced()
        try:
            _calls += 1
            r = await _http().post(BASE + "/api/relay", json=body)
            if r.status_code == 200:
                j = r.json()
                if isinstance(j, dict) and isinstance(j.get("error"), str):
                    last_err = j["error"]
                    await asyncio.sleep(0.5 * (2 ** attempt))
                    continue
                return unwrap(j)
            last_err = "HTTP %s" % r.status_code
            await asyncio.sleep(0.5 * (2 ** attempt))
        except (httpx.TimeoutException, httpx.TransportError) as e:
            last_err = repr(e)
            await asyncio.sleep(0.5 * (2 ** attempt))
    _LAST_ERR.append("%s: %s" % (name, str(last_err)[:80]))
    del _LAST_ERR[:-12]
    return None


_LAST_ERR = []


def errors():
    return list(_LAST_ERR)


# ---- tiny TTL cache ----
class TTL:
    def __init__(self, ttl):
        self.ttl = ttl
        self.v = {}

    def get(self, k):
        e = self.v.get(k)
        if e and time.monotonic() - e[0] < self.ttl:
            return e[1]
        return None

    def set(self, k, val):
        self.v[k] = (time.monotonic(), val)


async def cached(cache, key, name, params=None):
    """relay() with a TTL cache; never returns None if a stale value exists."""
    hit = cache.get(key)
    fresh = await relay(name, params)
    if fresh is not None:
        cache.set(key, ("ok", fresh))
        return fresh
    if hit is not None:
        return hit[1]           # serve stale on failure
    return None
