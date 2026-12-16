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
        allow_inf_nan=False,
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
    owned_cost_basis: float | None = Field(default=None, ge=0)
    cash_margin_required: bool = False
    margin_reference_price: float | None = Field(default=None, gt=0)
    owned_underlying_units: float | None = Field(default=None, ge=0)


class AnalyzeRequest(ApiModel):
    strategy: Literal[
        "covered-call",
        "bull-call-spread",
        "conversion",
    ]
    options: list[OptionRow] = Field(max_length=512)
    maturity_key: str
    underlying: UnderlyingExecution
    conversion_call_contracts: int = Field(default=1, ge=1)
    conversion_put_contracts: int = Field(default=1, ge=1)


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
    underlying_reference_price: float | None = None
    net_investment: float | None = None
    maturity_proceeds: float | None = None
    profit: float | None = None
    return_percent: float | None = None
    initial_margin: float | None = None
    margin_cash_top_up: float | None = None
    capital_required: float | None = None
    profit_per_contract: float | None = None
    return_on_committed_capital_percent: float | None = None
    ytm_on_committed_capital_percent: float | None = None
    cash_margin_required: bool | None = None
    call_contracts: int | None = None
    put_contracts: int | None = None
    covered_underlying_units: float | None = None
    extra_put_contracts: int | None = None
    extra_put_units: float | None = None
    extra_put_entry_cost: float | None = None
    minimum_profit: float | None = None
    maximum_extra_put_profit: float | None = None
    maximum_profit: float | None = None
    minimum_return_percent: float | None = None
    minimum_ytm_percent: float | None = None
    call_executable_volume: float | None = None
    put_executable_volume: float | None = None
    underlying_buy_fee_rate: float | None = None
    settlement_fee_rate: float | None = None
    total_net_investment: float | None = None
    guaranteed_maturity_proceeds: float | None = None


class AnalyzeResponse(ApiModel):
    items: list[AnalysisItem]


class HealthResponse(ApiModel):
    status: Literal["ok"] = "ok"
    service: str = Field(default="option-finder-financial")
