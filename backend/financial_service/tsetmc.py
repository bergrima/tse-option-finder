from __future__ import annotations

import json
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


TSETMC_BASE_URL = "https://cdn.tsetmc.com/api"
TSETMC_HEADERS = {
    "Accept": "application/json",
    "Cache-Control": "no-cache",
    "User-Agent": "Mozilla/5.0 OptionFinder/1.0",
}


class TsetmcFetchError(RuntimeError):
    pass


def fetch_tsetmc_json(path: str, timeout: float = 12) -> Any:
    normalized_path = path.lstrip("/")
    if not normalized_path or "://" in normalized_path or ".." in normalized_path:
        raise ValueError("مسیر منبع TSETMC نامعتبر است.")

    request = Request(
        f"{TSETMC_BASE_URL}/{normalized_path}",
        headers=TSETMC_HEADERS,
    )
    try:
        with urlopen(request, timeout=timeout) as response:
            return json.load(response)
    except HTTPError as error:
        raise TsetmcFetchError(f"TSETMC پاسخ {error.code} برگرداند.") from error
    except URLError as error:
        raise TsetmcFetchError(f"ارتباط با TSETMC برقرار نشد: {error.reason}") from error
    except (TimeoutError, json.JSONDecodeError) as error:
        raise TsetmcFetchError("پاسخ TSETMC دریافت یا خوانده نشد.") from error
