import asyncio
import unittest
from unittest.mock import patch
import time

from pydantic import ValidationError

from financial_service.models import AnalyzeRequest
from financial_service.security import LocalSecurityMiddleware, MAX_BODY


class SecurityTests(unittest.TestCase):
    def request(self, headers=None, chunks=None, count=1):
        async def run():
            async def app(scope, receive, send):
                await receive()
                await send({"type": "http.response.start", "status": 200, "headers": []})
                await send({"type": "http.response.body", "body": b"ok"})

            middleware = LocalSecurityMiddleware(app)
            status = None
            for _ in range(count):
                messages = list(chunks or [{"type": "http.request", "body": b"{}", "more_body": False}])

                async def receive():
                    return messages.pop(0)

                async def send(message):
                    nonlocal status
                    if message["type"] == "http.response.start":
                        status = message["status"]

                await middleware({"type": "http", "headers": headers or [(b"host", b"localhost:8000")]}, receive, send)
            return status

        return asyncio.run(run())

    def test_local_request_and_origin_allowlist(self):
        self.assertEqual(self.request(), 200)
        self.assertEqual(self.request([(b"host", b"attacker.invalid")]), 403)
        self.assertEqual(self.request([(b"host", b"localhost:8000"), (b"origin", b"https://attacker.invalid")]), 403)

    def test_chunked_body_and_rate_are_bounded(self):
        self.assertEqual(self.request(chunks=[{"type": "http.request", "body": b"x" * (MAX_BODY + 1)}]), 413)
        self.assertEqual(self.request(count=601), 429)

    def test_option_list_limit_is_enforced(self):
        with self.assertRaises(ValidationError):
            AnalyzeRequest.model_validate({"strategy": "covered-call", "options": [{}] * 513, "maturityKey": "", "underlying": {}})


class AnalysisConcurrencyTests(unittest.IsolatedAsyncioTestCase):
    async def test_four_normal_table_workers_queue_without_blocking_the_event_loop(self):
        from financial_service import main
        request = AnalyzeRequest.model_validate({"strategy": "covered-call", "options": [], "maturityKey": "", "underlying": {"ask": 1, "askVolume": 1, "spot": 1, "assetKind": "stock"}})

        def calculation(_):
            time.sleep(0.03)
            return []

        with patch.object(main, "analyze", calculation), patch.object(main, "analysis_slots", asyncio.Semaphore(2)):
            work = asyncio.gather(*(main.analyze_strategy(request) for _ in range(4)))
            await asyncio.sleep(0.005)
            self.assertFalse(work.done())
            results = await work
            self.assertEqual(len(results), 4)
            self.assertEqual(main.analysis_pending, 0)
