"""Bound local service requests and reject browser origins outside the app."""
import time
from collections import deque

from starlette.responses import JSONResponse

MAX_BODY = 1024 * 1024
ORIGINS = {"http://localhost:3000", "http://127.0.0.1:3000"}


class LocalSecurityMiddleware:
    def __init__(self, app):
        self.app = app
        self.requests = {}

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = dict(scope.get("headers", []))
        host = headers.get(b"host", b"").decode().split(":")[0]
        origin = headers.get(b"origin", b"").decode()
        if host not in {"localhost", "127.0.0.1"} or (origin and origin not in ORIGINS):
            return await JSONResponse({"detail": "درخواست فقط از برنامهٔ محلی پذیرفته می‌شود."}, 403)(scope, receive, send)
        now = time.monotonic()
        key = "analysis" if scope.get("path") == "/analyze" else "market"
        requests = self.requests.setdefault(key, deque())
        while requests and requests[0] <= now - 60:
            requests.popleft()
        if len(requests) >= (1800 if key == "analysis" else 600):
            return await JSONResponse({"detail": "درخواست‌ها بیش از حد مجاز است."}, 429, headers={"Retry-After": "60"})(scope, receive, send)
        requests.append(now)
        # Buffer at most MAX_BODY bytes, including chunked requests without a length.
        body = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            body.extend(message.get("body", b""))
            if len(body) > MAX_BODY:
                return await JSONResponse({"detail": "حجم درخواست بیش از حد مجاز است."}, 413)(scope, receive, send)
            if not message.get("more_body", False):
                break

        async def replay():
            return {"type": "http.request", "body": bytes(body), "more_body": False}

        await self.app(scope, replay, send)
