import threading
import time
from collections import defaultdict, deque

from app.core.errors import RateLimitError


class SlidingWindowRateLimiter:
    """In-process sliding window limiter. Good enough for a single API instance."""

    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, key: str, limit: int, window_seconds: int = 60) -> None:
        now = time.monotonic()
        with self._lock:
            q = self._hits[key]
            while q and now - q[0] > window_seconds:
                q.popleft()
            if len(q) >= limit:
                raise RateLimitError(f"Rate limit of {limit} requests per minute reached for AI actions.")
            q.append(now)

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


rate_limiter = SlidingWindowRateLimiter()
