import io
import unittest
from unittest.mock import patch
from urllib.error import URLError

from financial_service.tsetmc import TsetmcFetchError, fetch_tsetmc_json


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        self.close()


class TsetmcTests(unittest.TestCase):
    @patch("financial_service.tsetmc.urlopen")
    def test_fetches_only_the_requested_tsetmc_path(self, urlopen):
        urlopen.return_value = FakeResponse(b'{"instrumentOptMarketWatch": []}')

        payload = fetch_tsetmc_json(
            "Instrument/GetInstrumentOptionMarketWatch/1"
        )

        self.assertEqual(payload, {"instrumentOptMarketWatch": []})
        request = urlopen.call_args.args[0]
        self.assertEqual(
            request.full_url,
            "https://cdn.tsetmc.com/api/Instrument/GetInstrumentOptionMarketWatch/1",
        )

    def test_rejects_an_external_proxy_target(self):
        with self.assertRaises(ValueError):
            fetch_tsetmc_json("https://example.com/data")

    @patch("financial_service.tsetmc.urlopen", side_effect=URLError("offline"))
    def test_reports_network_failure(self, _urlopen):
        with self.assertRaises(TsetmcFetchError):
            fetch_tsetmc_json("BestLimits/1234567890")


if __name__ == "__main__":
    unittest.main()
