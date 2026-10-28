from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


def to_camel(value: str) -> str:
    head, *tail = value.split("_")
    return head + "".join(part.capitalize() for part in tail)


class ApiModel(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        serialize_by_alias=True,
    )


class OptionRow(ApiModel):
    contract_size: float = 0
    id: str
    ticker: str
    type: Literal["call", "put"]
    underlying: str
    underlying_ins_code: str
    market: Literal["بورس", "فرابورس"]
    last_price: float
    bid: float
    bid_volume: float
    ask: float
    ask_volume: float
    strike_price: float
    days_to_maturity: float
    maturity: str
    maturity_jalali: str
    open_interest: float
    volume: float
    underlying_last: float
    underlying_yesterday: float


class UnderlyingExecution(ApiModel):
    buy_blocked_reason: str = ""
    ask: float
    ask_volume: float
    spot: float
    asset_kind: Literal[
        "stock",
        "equity-etf",
        "mixed-etf",
        "fixed-income-etf",
        "commodity-etf",
    ]
    has_existing_position: bool = False


class PricingAssumptions(ApiModel):
    risk_free_rate: float
    volatility: float
    dividend_yield: float


class AnalyzeRequest(ApiModel):
    strategy: Literal[
        "covered-call",
        "bull-call-spread",
        "bear-call-spread",
        "conversion",
        "long-straddle",
    ]
    options: list[OptionRow]
    maturity_key: str
    underlying: UnderlyingExecution
    pricing: PricingAssumptions | None = None


class AnalysisItem(ApiModel):
    entry_cost: float | None = None
    long_exercise_cost: float = 0
    short_exercise_cost: float = 0
    option_id: str | None = None
    long_option_id: str | None = None
    short_option_id: str | None = None
    call_option_id: str | None = None
    put_option_id: str | None = None
    active_trading: bool
    inactive_reasons: list[str]
    executable_volume: float
    break_even: float | None = None
    max_return_percent: float | None = None
    max_loss: float | None = None
    ytm_percent: float | None = None
    hedge_percent: float | None = None
    distance_to_max_profit_percent: float | None = None
    risk_reward: float | None = None
    black_scholes_price: float | None = None
    net_investment: float | None = None
    maturity_proceeds: float | None = None
    profit: float | None = None
    return_percent: float | None = None
    lower_break_even: float | None = None
    upper_break_even: float | None = None
    total_premium: float | None = None
    downside_max_profit: float | None = None


class AnalyzeResponse(ApiModel):
    items: list[AnalysisItem]


class HealthResponse(ApiModel):
    status: Literal["ok"] = "ok"
    service: str = Field(default="option-finder-financial")


class PriceObservation(ApiModel):
    closing: float
    previous: float


class HistoricalVolatilityRequest(ApiModel):
    observations: list[PriceObservation]
    trading_days_per_year: int = 252


class HistoricalVolatilityResponse(ApiModel):
    volatility_percent: float
    observations: int
