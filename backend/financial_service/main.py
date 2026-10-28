import asyncio
import re
from typing import Any

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from fastapi import HTTPException

from .domain import analyze, historical_volatility
from .models import (
    AnalyzeRequest,
    AnalyzeResponse,
    HealthResponse,
    HistoricalVolatilityRequest,
    HistoricalVolatilityResponse,
)
from .tsetmc import TsetmcFetchError, fetch_tsetmc_json


app = FastAPI(
    title="Option Finder Financial Service",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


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


@app.get("/market/history/{ins_code}")
async def price_history(ins_code: str) -> Any:
    return await market_payload(
        f"ClosingPrice/GetClosingPriceDailyList/{validate_ins_code(ins_code)}/0"
    )


@app.post("/analyze", response_model=AnalyzeResponse)
async def analyze_strategy(request: AnalyzeRequest) -> AnalyzeResponse:
    try:
        return AnalyzeResponse(items=analyze(request))
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.post(
    "/historical-volatility",
    response_model=HistoricalVolatilityResponse,
)
async def calculate_historical_volatility(
    request: HistoricalVolatilityRequest,
) -> HistoricalVolatilityResponse:
    try:
        return historical_volatility(request)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
