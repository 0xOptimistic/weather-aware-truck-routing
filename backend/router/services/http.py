"""Shared HTTP session pooling and safe cache key helpers."""

from __future__ import annotations

import hashlib
import threading

import requests
from requests.adapters import HTTPAdapter

_THREAD_LOCAL = threading.local()


def get_session() -> requests.Session:
    """Return a thread-local requests.Session with pooled HTTPS connections."""
    session: requests.Session | None = getattr(_THREAD_LOCAL, "session", None)
    if session is None:
        session = requests.Session()
        adapter = HTTPAdapter(pool_connections=16, pool_maxsize=16)
        session.mount("https://", adapter)
        session.mount("http://", adapter)
        _THREAD_LOCAL.session = session
    return session


def make_cache_key(prefix: str, payload: str) -> str:
    """Build a collision-resistant, memcached-safe cache key."""
    digest = hashlib.sha256(payload.encode("utf-8")).hexdigest()[:32]
    return f"{prefix}:{digest}"
