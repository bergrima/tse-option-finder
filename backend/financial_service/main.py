import asyncio
import re
from datetime import datetime
from typing import Any
from urllib.parse import quote

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from .domain import analyze
from .models import (
    AnalyzeRequest,
    AnalyzeResponse,
    HealthResponse,
)
from .tsetmc import TsetmcFetchError, fetch_tsetmc_json
from .security import LocalSecurityMiddleware


app = FastAPI(
    title="Option Finder Financial Service",
    version="1.0.0",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)
app.add_middleware(LocalSecurityMiddleware)
analysis_slots = asyncio.Semaphore(2)
analysis_pending = 0


@app.get("/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    return HealthResponse()


def validate_ins_code(ins_code: str) -> str:
    if not re.fullmatch(r"\d{10,20}", ins_code):
        raise HTTPException(status_code=400, detail="شناسه دارایی پایه نامعتبر است.")
    return ins_code


async def market_payload(path: str) -> Any:
    try:
        return await asyncio.to_thread(fetch_tsetmc_json, path)
    except TsetmcFetchError as error:
        raise HTTPException(status_code=502, detail=str(error)) from error


@app.get("/market/options/{market_code}")
async def option_market_watch(market_code: int) -> Any:
    if market_code not in (1, 2):
        raise HTTPException(status_code=400, detail="کد بازار نامعتبر است.")
    return await market_payload(
        f"Instrument/GetInstrumentOptionMarketWatch/{market_code}"
    )


@app.get("/market/best-limits/{ins_code}")
async def best_limits(ins_code: str) -> Any:
    return await market_payload(f"BestLimits/{validate_ins_code(ins_code)}")


@app.get("/market/closing-price/{ins_code}")
async def closing_price(ins_code: str) -> Any:
    return await market_payload(
        f"ClosingPrice/GetClosingPriceInfo/{validate_ins_code(ins_code)}"
    )


@app.get("/market/instrument-info/{ins_code}")
async def instrument_info(ins_code: str) -> Any:
    return await market_payload(
        f"Instrument/GetInstrumentInfo/{validate_ins_code(ins_code)}"
    )


@app.get("/market/instrument-search/{symbol}")
async def instrument_search(symbol: str) -> Any:
    if not re.fullmatch(r"[\w\s\u200c]{1,40}", symbol):
        raise HTTPException(status_code=400, detail="نماد صندوق نامعتبر است.")
    return await market_payload(f"Instrument/GetInstrumentSearch/{quote(symbol, safe='')}")


@app.get("/market/closing-price/{ins_code}/{day}")
async def daily_closing_price(ins_code: str, day: str) -> Any:
    if not re.fullmatch(r"[0-9]{8}", day):
        raise HTTPException(status_code=400, detail="تاریخ قیمت پایانی نامعتبر است.")
    try:
        datetime.strptime(day, "%Y%m%d")
    except ValueError as error:
        raise HTTPException(status_code=400, detail="تاریخ قیمت پایانی نامعتبر است.") from error
    return await market_payload(
        f"ClosingPrice/GetClosingPriceDaily/{validate_ins_code(ins_code)}/{day}"
    )


@app.post("/analyze", response_model=AnalyzeResponse)
async def analyze_strategy(request: AnalyzeRequest) -> AnalyzeResponse:
    global analysis_pending
    # Four table workers can queue normally, while total pending work stays bounded.
    if analysis_pending >= 8:
        raise HTTPException(status_code=503, detail="سرویس محاسبه مشغول است؛ کمی بعد دوباره تلاش کن.")
    analysis_pending += 1
    try:
        async with analysis_slots:
            items = await asyncio.to_thread(analyze, request)
            return AnalyzeResponse(items=items)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    finally:
        analysis_pending -= 1
