from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path

from .models import (
    AnalysisItem,
    AnalyzeRequest,
    OptionRow,
    UnderlyingExecution,
)


@dataclass(frozen=True)
class FeeSchedule:
    stock_buy: float
    stock_sell: float
    equity_etf_buy: float
    equity_etf_sell: float
    mixed_etf_buy: float
    mixed_etf_sell: float
    fixed_income_etf_buy: float
    fixed_income_etf_sell: float
    commodity_etf_buy: float
    commodity_etf_sell: float
    option_buy_tse: float
    option_sell_tse: float
    option_buy_ifb: float
    option_sell_ifb: float
    option_exercise: float
    stock_settlement_tax: float
    option_margin_a: float
    option_margin_b: float
    option_margin_rounding: float


FEES = FeeSchedule(**json.loads(Path(__file__).with_name("fees.json").read_text(encoding="utf-8")))


def maturity_key(option: OptionRow) -> str:
    return f"{option.maturity}|{option.maturity_jalali}|{option.days_to_maturity:g}"


def finite_or_none(value: float) -> float | None:
    return value if math.isfinite(value) else None


def annualized_return(maturity_factor: float, days_to_maturity: float) -> float:
    if days_to_maturity <= 0 or maturity_factor <= 0:
        return math.nan
    annualized_log = math.log(maturity_factor) * (365 / days_to_maturity)
    # Very cheap spreads near expiry can imply a mathematically enormous YTM.
    # Returning infinity lets finite_or_none serialize it as null instead of
    # allowing Python's exponentiation to crash the whole analysis request.
    if annualized_log > math.log(float.fromhex("0x1.fffffffffffffp+1023")):
        return math.inf
    return math.expm1(annualized_log) * 100


def asset_fees(asset_kind: str) -> tuple[float, float]:
    buy_fees = {
        "stock": FEES.stock_buy,
        "equity-etf": FEES.equity_etf_buy,
        "mixed-etf": FEES.mixed_etf_buy,
        "fixed-income-etf": FEES.fixed_income_etf_buy,
        "commodity-etf": FEES.commodity_etf_buy,
    }
    return (
        buy_fees[asset_kind],
        FEES.stock_settlement_tax if asset_kind == "stock" else 0,
    )


def option_buy_fee(option: OptionRow) -> float:
    return FEES.option_buy_ifb if option.market == "فرابورس" else FEES.option_buy_tse


def option_sell_fee(option: OptionRow) -> float:
    return FEES.option_sell_ifb if option.market == "فرابورس" else FEES.option_sell_tse


def order_side_issues(
    label: str,
    side: LiteralSide,
    price: float,
    volume: float,
) -> list[str]:
    issues: list[str] = []
    if price <= 0:
        issues.append(f"{label}: قیمت {side} موجود نیست")
    if volume <= 0:
        issues.append(f"{label}: حجم {side} صفر است")
    return issues


LiteralSide = str


def underlying_reference_price(underlying: UnderlyingExecution) -> float:
    if underlying.ask > 0 and underlying.ask_volume > 0 and not underlying.buy_blocked_reason:
        return underlying.ask
    return underlying.spot if underlying.has_existing_position else 0


def underlying_purchase_issues(
    underlying: UnderlyingExecution, option: OptionRow, reference_price: float,
) -> list[str]:
    if underlying.has_existing_position:
        return [] if reference_price > 0 else ["آخرین قیمت دارایی پایه موجود نیست"]
    if underlying.buy_blocked_reason:
        return [underlying.buy_blocked_reason]
    issues = order_side_issues("دارایی پایه", "Ask", underlying.ask, underlying.ask_volume)
    if option.contract_size <= 0:
        issues.append("اندازه قرارداد برای بررسی حجم خرید دارایی پایه مشخص نیست")
    elif underlying.ask_volume < option.contract_size:
        issues.append("حجم فروش معتبر دارایی پایه برای خرید حتی یک قرارداد کافی نیست")
    return issues


def underlying_capacity(underlying: UnderlyingExecution, option: OptionRow, option_capacity: float) -> float:
    if underlying.has_existing_position:
        if underlying.owned_underlying_units is None:
            return option_capacity
        if option.contract_size <= 0:
            return 0
        return min(option_capacity, math.floor(underlying.owned_underlying_units / option.contract_size))
    if underlying.buy_blocked_reason or underlying.ask <= 0 or option.contract_size <= 0:
        return 0
    return min(option_capacity, math.floor(underlying.ask_volume / option.contract_size))


def analyze_covered_call(
    option: OptionRow,
    underlying: UnderlyingExecution,
) -> AnalysisItem:
    buy_fee, settlement_tax = asset_fees(underlying.asset_kind)
    underlying_reference = underlying_reference_price(underlying)
    stock_cost = (
        underlying.owned_cost_basis
        if underlying.has_existing_position and underlying.owned_cost_basis is not None
        else underlying_reference
        if underlying.has_existing_position
        else underlying_reference * (1 + buy_fee) if underlying_reference > 0 else math.nan
    )
    premium = option.bid * (1 - option_sell_fee(option))
    break_even = stock_cost - premium
    short_exercise_cost = option.strike_price * (FEES.option_exercise + settlement_tax)
    proceeds = option.strike_price - short_exercise_cost
    max_profit = proceeds - break_even
    max_return = max_profit / break_even * 100 if break_even > 0 else math.nan
    maturity_factor = proceeds / break_even if break_even > 0 else 0
    underlying_issues = underlying_purchase_issues(underlying, option, underlying_reference)
    issues = [
        *underlying_issues,
        *order_side_issues("Call", "Bid", option.bid, option.bid_volume),
        *order_side_issues("Call", "Ask", option.ask, option.ask_volume),
    ]
    if (underlying.has_existing_position and underlying.owned_underlying_units is not None
            and underlying_capacity(underlying, option, math.inf) < 1):
        issues.append("تعداد سهم آزاد برای پوشش یک قرارداد کافی نیست")
    return AnalysisItem(
        option_id=option.id,
        entry_cost=finite_or_none(break_even),
        short_exercise_cost=short_exercise_cost,
        active_trading=not issues,
        inactive_reasons=issues,
        executable_volume=(
            underlying_capacity(underlying, option, option.bid_volume)
            if underlying_reference > 0 else 0
        ),
        underlying_reference_price=underlying_reference if underlying_reference > 0 else None,
        break_even=finite_or_none(break_even),
        max_return_percent=finite_or_none(max_return),
        ytm_percent=finite_or_none(
            annualized_return(maturity_factor, option.days_to_maturity)
        ),
        hedge_percent=finite_or_none(
            (break_even - underlying_reference) / underlying_reference * 100
            if underlying_reference > 0
            else math.nan
        ),
        distance_to_max_profit_percent=finite_or_none(
            (option.strike_price - underlying_reference) / underlying_reference * 100
            if underlying_reference > 0
            else math.nan
        ),
    )


def analyze_bull_call_spread(
    long_call: OptionRow,
    short_call: OptionRow,
    underlying: UnderlyingExecution,
) -> AnalysisItem:
    _, settlement_tax = asset_fees(underlying.asset_kind)
    long_cost = long_call.ask * (1 + option_buy_fee(long_call))
    short_credit = short_call.bid * (1 - option_sell_fee(short_call))
    net_debit = long_cost - short_credit
    strike_width = short_call.strike_price - long_call.strike_price
    long_exercise_cost = long_call.strike_price * FEES.option_exercise
    short_exercise_cost = short_call.strike_price * (FEES.option_exercise + settlement_tax)
    exercise_costs = long_exercise_cost + short_exercise_cost
    # The table compares physical settlement of both calls with letting the spread expire.
    settlement_profit = strike_width - net_debit - exercise_costs
    max_loss = max(net_debit, 0)
    risk_reward = settlement_profit / max_loss if max_loss > 0 else math.nan
    return_factor = 1 + risk_reward if max_loss > 0 else 0
    break_even = long_call.strike_price + net_debit + long_exercise_cost
    issues = [
        *order_side_issues(
            "Call خریداری‌شونده", "Ask", long_call.ask, long_call.ask_volume
        ),
        *order_side_issues(
            "Call فروخته‌شونده", "Bid", short_call.bid, short_call.bid_volume
        ),
    ]
    return AnalysisItem(
        long_option_id=long_call.id,
        entry_cost=finite_or_none(net_debit),
        long_exercise_cost=long_exercise_cost,
        short_exercise_cost=short_exercise_cost,
        short_option_id=short_call.id,
        active_trading=not issues,
        inactive_reasons=issues,
        executable_volume=min(long_call.ask_volume, short_call.bid_volume),
        break_even=finite_or_none(break_even),
        max_return_percent=finite_or_none(risk_reward * 100),
        max_loss=finite_or_none(max_loss),
        ytm_percent=finite_or_none(
            annualized_return(return_factor, long_call.days_to_maturity)
        ),
        hedge_percent=finite_or_none(
            (break_even - underlying.spot) / underlying.spot * 100
            if underlying.spot > 0
            else math.nan
        ),
        distance_to_max_profit_percent=finite_or_none(
            (short_call.strike_price - underlying.spot)
            / underlying.spot
            * 100
            if underlying.spot > 0
            else math.nan
        ),
        risk_reward=finite_or_none(risk_reward),
    )


def analyze_conversion(
    call: OptionRow,
    put: OptionRow,
    underlying: UnderlyingExecution,
    call_contracts: int = 1,
    put_contracts: int = 1,
) -> AnalysisItem:
    if (call.strike_price != put.strike_price
            or maturity_key(call) != maturity_key(put)
            or call.underlying_ins_code != put.underlying_ins_code
            or call.type != "call" or put.type != "put"):
        raise ValueError("کانورژن به Call و Put هم‌اعمال، هم‌سررسید و با دارایی پایه یکسان نیاز دارد.")
    if call_contracts < 1 or put_contracts < call_contracts:
        raise ValueError("تعداد Put باید حداقل برابر تعداد Call فروخته‌شده باشد.")
    buy_fee, settlement_tax = asset_fees(underlying.asset_kind)
    underlying_reference = underlying_reference_price(underlying)
    contract_size_valid = call.contract_size > 0 and call.contract_size == put.contract_size
    contract_size = call.contract_size if contract_size_valid else math.nan
    covered_units = call_contracts * contract_size
    extra_put_contracts = put_contracts - call_contracts
    extra_put_units = extra_put_contracts * contract_size
    stock_cost_per_unit = (
        underlying.owned_cost_basis
        if underlying.has_existing_position and underlying.owned_cost_basis is not None
        else underlying_reference
        if underlying.has_existing_position
        else underlying_reference * (1 + buy_fee)
        if underlying_reference > 0
        else math.nan
    )
    stock_cost = stock_cost_per_unit * covered_units
    put_cost = put.ask * put_contracts * contract_size * (1 + option_buy_fee(put))
    call_credit = call.bid * call_contracts * contract_size * (1 - option_sell_fee(call))
    investment = stock_cost + put_cost - call_credit
    settlement_fee_rate = FEES.option_exercise + settlement_tax
    proceeds = call.strike_price * covered_units * (1 - settlement_fee_rate)
    profit = proceeds - investment
    legacy_investment = investment / covered_units if covered_units > 0 else math.nan
    legacy_proceeds = proceeds / covered_units if covered_units > 0 else math.nan
    legacy_profit = profit / covered_units if covered_units > 0 else math.nan
    return_percent = profit / investment * 100 if investment > 0 else math.nan
    maturity_factor = proceeds / investment if investment > 0 else 0
    extra_put_entry_cost = put.ask * extra_put_units * (1 + option_buy_fee(put))
    maximum_extra_put_profit = extra_put_units * call.strike_price * (1 - settlement_fee_rate)
    maximum_profit = profit + maximum_extra_put_profit
    margin_reference = underlying.margin_reference_price or underlying.spot
    margin_risk = math.nan
    initial_margin = math.nan
    capital_required = math.nan
    profit_per_contract = math.nan
    return_on_committed_capital = math.nan
    ytm_on_committed_capital = math.nan
    if contract_size_valid and investment > 0:
        profit_per_contract = profit / call_contracts
        if underlying.cash_margin_required:
            if margin_reference > 0 and call.bid > 0:
                out_of_money = max(call.strike_price - margin_reference, 0) * contract_size
                raw_margin_risk_per_contract = max(
                    FEES.option_margin_a * margin_reference * contract_size - out_of_money,
                    FEES.option_margin_b * margin_reference * contract_size,
                    0,
                )
                step = FEES.option_margin_rounding
                margin_risk = (
                    (math.floor(raw_margin_risk_per_contract / step) + 1)
                    * step
                    * call_contracts
                )
                initial_margin = call.bid * covered_units + margin_risk
            capital_required = investment + initial_margin
        else:
            margin_risk = 0
            initial_margin = 0
            capital_required = investment
        if capital_required > 0:
            return_on_committed_capital = profit / capital_required * 100
            ytm_on_committed_capital = annualized_return(
                1 + profit / capital_required,
                call.days_to_maturity,
            )
    underlying_issues = underlying_purchase_issues(underlying, call, underlying_reference)
    issues = [
        *underlying_issues,
        *order_side_issues(
            "Call فروخته‌شونده", "Bid", call.bid, call.bid_volume
        ),
        *order_side_issues(
            "Call فروخته‌شونده", "Ask", call.ask, call.ask_volume
        ),
        *order_side_issues(
            "Put خریداری‌شونده", "Ask", put.ask, put.ask_volume
        ),
        *order_side_issues(
            "Put خریداری‌شونده", "Bid", put.bid, put.bid_volume
        ),
    ]
    if not contract_size_valid:
        issues.append("اندازه قرارداد Call و Put یکسان و معتبر نیست")
    if call.bid_volume < call_contracts:
        issues.append("حجم Bid در Call برای تعداد درخواستی کافی نیست")
    if put.ask_volume < put_contracts:
        issues.append("حجم Ask در Put برای تعداد درخواستی کافی نیست")
    if contract_size_valid and not underlying.has_existing_position and underlying.ask_volume < covered_units:
        issues.append("حجم Ask دارایی پایه برای پوشش تعداد Call کافی نیست")
    if underlying.has_existing_position:
        if (underlying.owned_underlying_units is not None
                and underlying.owned_underlying_units < covered_units):
            issues.append("تعداد سهم آزاد از پوشش لازم Call کمتر است")
    if underlying.cash_margin_required and margin_reference <= 0:
        issues.append("قیمت مبنای دارایی پایه برای محاسبه وجه تضمین موجود نیست")
    return AnalysisItem(
        call_option_id=call.id,
        put_option_id=put.id,
        active_trading=not issues,
        inactive_reasons=issues,
        executable_volume=(
            min(
                math.floor(call.bid_volume / call_contracts),
                math.floor(put.ask_volume / put_contracts),
                (
                    math.floor(underlying.owned_underlying_units / covered_units)
                    if underlying.has_existing_position
                    and underlying.owned_underlying_units is not None
                    and covered_units > 0
                    else math.floor(underlying_capacity(underlying, call, math.inf) / call_contracts)
                    if not underlying.has_existing_position
                    else math.floor(call.bid_volume / call_contracts)
                ),
            )
            if underlying_reference > 0 else 0
        ),
        underlying_reference_price=underlying_reference if underlying_reference > 0 else None,
        net_investment=finite_or_none(legacy_investment),
        maturity_proceeds=finite_or_none(legacy_proceeds),
        profit=finite_or_none(legacy_profit),
        return_percent=finite_or_none(return_percent),
        ytm_percent=finite_or_none(
            annualized_return(maturity_factor, call.days_to_maturity)
        ),
        initial_margin=finite_or_none(initial_margin),
        margin_cash_top_up=finite_or_none(margin_risk),
        capital_required=finite_or_none(capital_required),
        profit_per_contract=finite_or_none(profit_per_contract),
        return_on_committed_capital_percent=finite_or_none(return_on_committed_capital),
        ytm_on_committed_capital_percent=finite_or_none(ytm_on_committed_capital),
        cash_margin_required=underlying.cash_margin_required,
        call_contracts=call_contracts,
        put_contracts=put_contracts,
        covered_underlying_units=finite_or_none(covered_units),
        extra_put_contracts=extra_put_contracts,
        extra_put_units=finite_or_none(extra_put_units),
        extra_put_entry_cost=finite_or_none(extra_put_entry_cost),
        minimum_profit=finite_or_none(profit),
        maximum_extra_put_profit=finite_or_none(maximum_extra_put_profit),
        maximum_profit=finite_or_none(maximum_profit),
        minimum_return_percent=finite_or_none(return_on_committed_capital),
        minimum_ytm_percent=finite_or_none(ytm_on_committed_capital),
        call_executable_volume=call.bid_volume,
        put_executable_volume=put.ask_volume,
        underlying_buy_fee_rate=buy_fee,
        settlement_fee_rate=settlement_fee_rate,
        total_net_investment=finite_or_none(investment),
        guaranteed_maturity_proceeds=finite_or_none(proceeds),
    )


def analyze(request: AnalyzeRequest) -> list[AnalysisItem]:
    if request.underlying.asset_kind == "commodity-etf":
        raise ValueError("اختیار بورس کالا به جدول کارمزد و تسویه مستقل نیاز دارد و فعلاً پشتیبانی نمی‌شود.")
    rows = [
        option
        for option in request.options
        if maturity_key(option) == request.maturity_key
    ]
    if len({row.underlying_ins_code for row in rows}) > 1:
        raise ValueError("تمام پایه‌های استراتژی باید یک دارایی پایه داشته باشند.")
    if request.strategy == "covered-call":
        return [
            analyze_covered_call(option, request.underlying)
            for option in rows
            if option.type == "call"
        ]

    calls = sorted(
        (option for option in rows if option.type == "call"),
        key=lambda option: option.strike_price,
    )
    if request.strategy == "bull-call-spread":
        return [
            analyze_bull_call_spread(
                long_call,
                short_call,
                request.underlying,
            )
            for index, long_call in enumerate(calls)
            for short_call in calls[index + 1 :]
            if short_call.strike_price > long_call.strike_price
        ]

    puts_by_strike = {
        option.strike_price: option
        for option in rows
        if option.type == "put"
    }

    return [
        analyze_conversion(
            call,
            puts_by_strike[call.strike_price],
            request.underlying,
            request.conversion_call_contracts,
            request.conversion_put_contracts,
        )
        for call in calls
        if call.strike_price in puts_by_strike
    ]
