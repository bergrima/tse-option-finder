from __future__ import annotations

import math
from dataclasses import dataclass

from .models import (
    AnalysisItem,
    AnalyzeRequest,
    HistoricalVolatilityRequest,
    HistoricalVolatilityResponse,
    OptionRow,
    PricingAssumptions,
    UnderlyingExecution,
)


@dataclass(frozen=True)
class FeeSchedule:
    stock_buy: float = 0.003712
    stock_sell: float = 0.0088
    equity_etf_buy: float = 0.002245
    equity_etf_sell: float = 0.0023
    mixed_etf_buy: float = 0.001175
    mixed_etf_sell: float = 0.0012625
    fixed_income_etf_buy: float = 0.00036875
    fixed_income_etf_sell: float = 0.00036875
    commodity_etf_buy: float = 0.0012
    commodity_etf_sell: float = 0.0012
    option_buy_tse: float = 0.00103
    option_sell_tse: float = 0.00103
    option_buy_ifb: float = 0.00102
    option_sell_ifb: float = 0.00103
    option_exercise: float = 0.0005
    stock_settlement_tax: float = 0.005


FEES = FeeSchedule()


def historical_volatility(
    request: HistoricalVolatilityRequest,
) -> HistoricalVolatilityResponse:
    returns = [
        math.log(item.closing / item.previous)
        for item in request.observations
        if item.closing > 0 and item.previous > 0
    ]
    if len(returns) < 20:
        raise ValueError("تعداد روزهای معتبر برای محاسبه نوسان کافی نیست.")
    mean = sum(returns) / len(returns)
    variance = sum((value - mean) ** 2 for value in returns) / (
        len(returns) - 1
    )
    volatility_percent = (
        math.sqrt(variance)
        * math.sqrt(request.trading_days_per_year)
        * 100
    )
    return HistoricalVolatilityResponse(
        volatility_percent=volatility_percent,
        observations=len(returns),
    )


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


def normal_cdf(value: float) -> float:
    sign = -1 if value < 0 else 1
    x = abs(value) / math.sqrt(2)
    t = 1 / (1 + 0.3275911 * x)
    erf = 1 - (
        (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592)
        * t
        * math.exp(-(x * x))
    )
    return 0.5 * (1 + sign * erf)


def black_scholes_call(
    spot: float,
    strike: float,
    years: float,
    pricing: PricingAssumptions,
) -> float:
    if spot <= 0 or strike <= 0 or years <= 0 or pricing.volatility <= 0:
        return math.nan
    standard_deviation = pricing.volatility * math.sqrt(years)
    d1 = (
        math.log(spot / strike)
        + (
            pricing.risk_free_rate
            - pricing.dividend_yield
            + (pricing.volatility**2) / 2
        )
        * years
    ) / standard_deviation
    d2 = d1 - standard_deviation
    return (
        spot
        * math.exp(-pricing.dividend_yield * years)
        * normal_cdf(d1)
        - strike
        * math.exp(-pricing.risk_free_rate * years)
        * normal_cdf(d2)
    )


def theoretical_call(
    option: OptionRow,
    spot: float,
    pricing: PricingAssumptions | None,
) -> float:
    if pricing is None:
        return math.nan
    return black_scholes_call(
        spot=spot,
        strike=option.strike_price,
        years=option.days_to_maturity / 365,
        pricing=pricing,
    )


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


def underlying_purchase_issues(underlying: UnderlyingExecution, option: OptionRow) -> list[str]:
    if underlying.has_existing_position:
        return [] if underlying.spot > 0 else ["آخرین قیمت دارایی پایه موجود نیست"]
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
        return option_capacity
    if underlying.buy_blocked_reason or underlying.ask <= 0 or option.contract_size <= 0:
        return 0
    return min(option_capacity, math.floor(underlying.ask_volume / option.contract_size))


def analyze_covered_call(
    option: OptionRow,
    underlying: UnderlyingExecution,
    pricing: PricingAssumptions | None,
) -> AnalysisItem:
    buy_fee, settlement_tax = asset_fees(underlying.asset_kind)
    underlying_reference = (
        underlying.spot if underlying.has_existing_position else underlying.ask
    )
    stock_cost = (
        underlying_reference
        if underlying.has_existing_position and underlying_reference > 0
        else underlying_reference * (1 + buy_fee)
        if underlying_reference > 0
        else math.nan
    )
    premium = option.bid * (1 - option_sell_fee(option))
    break_even = stock_cost - premium
    proceeds = option.strike_price * (
        1 - FEES.option_exercise - settlement_tax
    )
    max_profit = proceeds - break_even
    max_return = max_profit / break_even * 100 if break_even > 0 else math.nan
    maturity_factor = proceeds / break_even if break_even > 0 else 0
    underlying_issues = underlying_purchase_issues(underlying, option)
    issues = [
        *underlying_issues,
        *order_side_issues("Call", "Bid", option.bid, option.bid_volume),
        *order_side_issues("Call", "Ask", option.ask, option.ask_volume),
    ]
    spot = underlying.spot or underlying.ask
    return AnalysisItem(
        option_id=option.id,
        entry_cost=finite_or_none(break_even),
        short_exercise_cost=option.strike_price * (FEES.option_exercise + settlement_tax),
        active_trading=not issues,
        inactive_reasons=issues,
        executable_volume=underlying_capacity(underlying, option, option.bid_volume),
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
        black_scholes_price=finite_or_none(
            theoretical_call(option, spot, pricing)
        ),
    )


def analyze_bull_call_spread(
    long_call: OptionRow,
    short_call: OptionRow,
    underlying: UnderlyingExecution,
    pricing: PricingAssumptions | None,
) -> AnalysisItem:
    _, settlement_tax = asset_fees(underlying.asset_kind)
    long_cost = long_call.ask * (1 + option_buy_fee(long_call))
    short_credit = short_call.bid * (1 - option_sell_fee(short_call))
    net_debit = long_cost - short_credit
    exercise_costs = (
        long_call.strike_price * FEES.option_exercise
        + short_call.strike_price
        * (FEES.option_exercise + settlement_tax)
    )
    strike_width = short_call.strike_price - long_call.strike_price
    # Physical exercise charges cause a jump at each strike. Include both
    # sides of those boundaries when computing extrema.
    long_exercise_cost = long_call.strike_price * FEES.option_exercise
    short_exercise_cost = short_call.strike_price * (FEES.option_exercise + settlement_tax)
    max_profit = max(-net_debit, strike_width - net_debit - long_exercise_cost,
                     strike_width - net_debit - exercise_costs)
    max_loss = max(net_debit + long_exercise_cost,
                   net_debit + exercise_costs - strike_width, 0)
    break_even = (
        long_call.strike_price
        + net_debit
        + long_call.strike_price * FEES.option_exercise
    )
    max_return = max_profit / max_loss * 100 if max_loss > 0 else math.nan
    return_factor = 1 + max_profit / max_loss if max_loss > 0 else 0
    issues = [
        *order_side_issues(
            "Call خریداری‌شونده", "Ask", long_call.ask, long_call.ask_volume
        ),
        *order_side_issues(
            "Call خریداری‌شونده", "Bid", long_call.bid, long_call.bid_volume
        ),
        *order_side_issues(
            "Call فروخته‌شونده", "Bid", short_call.bid, short_call.bid_volume
        ),
        *order_side_issues(
            "Call فروخته‌شونده", "Ask", short_call.ask, short_call.ask_volume
        ),
    ]
    long_theoretical = theoretical_call(long_call, underlying.spot, pricing)
    short_theoretical = theoretical_call(short_call, underlying.spot, pricing)
    theoretical_spread = (
        long_theoretical - short_theoretical if pricing else math.nan
    )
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
        max_return_percent=finite_or_none(max_return),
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
        risk_reward=finite_or_none(
            max_profit / max_loss if max_loss > 0 else math.nan
        ),
        black_scholes_price=finite_or_none(theoretical_spread),
    )


def analyze_bear_call_spread(
    short_call: OptionRow,
    long_call: OptionRow,
    underlying: UnderlyingExecution,
    pricing: PricingAssumptions | None,
) -> AnalysisItem:
    """Analyze a short lower-strike call hedged by a long higher-strike call."""
    _, settlement_tax = asset_fees(underlying.asset_kind)
    short_credit = short_call.bid * (1 - option_sell_fee(short_call))
    long_cost = long_call.ask * (1 + option_buy_fee(long_call))
    net_credit = short_credit - long_cost
    exercise_costs = (
        short_call.strike_price * (FEES.option_exercise + settlement_tax)
        + long_call.strike_price * FEES.option_exercise
    )
    strike_width = long_call.strike_price - short_call.strike_price
    max_profit = net_credit
    max_loss = max(strike_width - net_credit + exercise_costs, 0)
    break_even = (
        short_call.strike_price
        + net_credit
        - short_call.strike_price * (FEES.option_exercise + settlement_tax)
    )
    max_return = max_profit / max_loss * 100 if max_loss > 0 else math.nan
    return_factor = 1 + max_profit / max_loss if max_loss > 0 else 0
    issues = [
        *order_side_issues(
            "Call فروخته‌شونده", "Bid", short_call.bid, short_call.bid_volume
        ),
        *order_side_issues(
            "Call فروخته‌شونده", "Ask", short_call.ask, short_call.ask_volume
        ),
        *order_side_issues(
            "Call خریداری‌شونده", "Ask", long_call.ask, long_call.ask_volume
        ),
        *order_side_issues(
            "Call خریداری‌شونده", "Bid", long_call.bid, long_call.bid_volume
        ),
    ]
    if net_credit <= 0:
        issues.append("اعتبار خالص ورود مثبت نیست")
    short_theoretical = theoretical_call(short_call, underlying.spot, pricing)
    long_theoretical = theoretical_call(long_call, underlying.spot, pricing)
    theoretical_spread = (
        short_theoretical - long_theoretical if pricing else math.nan
    )
    return AnalysisItem(
        long_option_id=long_call.id,
        entry_cost=finite_or_none(-net_credit),
        long_exercise_cost=long_call.strike_price * FEES.option_exercise,
        short_exercise_cost=short_call.strike_price * (FEES.option_exercise + settlement_tax),
        short_option_id=short_call.id,
        active_trading=not issues,
        inactive_reasons=issues,
        executable_volume=min(short_call.bid_volume, long_call.ask_volume),
        break_even=finite_or_none(break_even),
        max_return_percent=finite_or_none(max_return),
        max_loss=finite_or_none(max_loss),
        profit=finite_or_none(max_profit),
        ytm_percent=finite_or_none(
            annualized_return(return_factor, short_call.days_to_maturity)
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
        risk_reward=finite_or_none(
            max_profit / max_loss if max_loss > 0 else math.nan
        ),
        black_scholes_price=finite_or_none(theoretical_spread),
    )


def analyze_conversion(
    call: OptionRow,
    put: OptionRow,
    underlying: UnderlyingExecution,
) -> AnalysisItem:
    if (call.strike_price != put.strike_price
            or maturity_key(call) != maturity_key(put)
            or call.underlying_ins_code != put.underlying_ins_code
            or call.type != "call" or put.type != "put"):
        raise ValueError("کانورژن به Call و Put هم‌اعمال، هم‌سررسید و با دارایی پایه یکسان نیاز دارد.")
    buy_fee, settlement_tax = asset_fees(underlying.asset_kind)
    underlying_reference = (
        underlying.spot if underlying.has_existing_position else underlying.ask
    )
    stock_cost = (
        underlying_reference
        if underlying.has_existing_position and underlying_reference > 0
        else underlying_reference * (1 + buy_fee)
        if underlying_reference > 0
        else math.nan
    )
    put_cost = put.ask * (1 + option_buy_fee(put))
    call_credit = call.bid * (1 - option_sell_fee(call))
    investment = stock_cost + put_cost - call_credit
    proceeds = call.strike_price * (
        1 - FEES.option_exercise - settlement_tax
    )
    profit = proceeds - investment
    return_percent = profit / investment * 100 if investment > 0 else math.nan
    maturity_factor = proceeds / investment if investment > 0 else 0
    underlying_issues = underlying_purchase_issues(underlying, call)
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
    return AnalysisItem(
        call_option_id=call.id,
        put_option_id=put.id,
        active_trading=not issues,
        inactive_reasons=issues,
        executable_volume=underlying_capacity(underlying, call, min(call.bid_volume, put.ask_volume)),
        net_investment=finite_or_none(investment),
        maturity_proceeds=finite_or_none(proceeds),
        profit=finite_or_none(profit),
        return_percent=finite_or_none(return_percent),
        ytm_percent=finite_or_none(
            annualized_return(maturity_factor, call.days_to_maturity)
        ),
    )


def analyze_long_straddle(
    call: OptionRow,
    put: OptionRow,
    underlying: UnderlyingExecution,
) -> AnalysisItem:
    """Analyze buying an equal-strike, equal-expiry call and put."""
    call_cost = call.ask * (1 + option_buy_fee(call))
    put_cost = put.ask * (1 + option_buy_fee(put))
    total_premium = call_cost + put_cost
    exercise_cost = call.strike_price * FEES.option_exercise
    _, settlement_tax = asset_fees(underlying.asset_kind)
    put_exercise_cost = put.strike_price * (FEES.option_exercise + settlement_tax)
    lower_break_even = call.strike_price - total_premium - put_exercise_cost
    upper_break_even = call.strike_price + total_premium + exercise_cost
    downside_max_profit = call.strike_price - total_premium - put_exercise_cost
    issues = [
        *order_side_issues(
            "Call خریداری‌شونده", "Ask", call.ask, call.ask_volume
        ),
        *order_side_issues(
            "Put خریداری‌شونده", "Ask", put.ask, put.ask_volume
        ),
    ]
    return AnalysisItem(
        call_option_id=call.id,
        put_option_id=put.id,
        entry_cost=total_premium,
        long_exercise_cost=exercise_cost,
        short_exercise_cost=put_exercise_cost,
        active_trading=not issues,
        inactive_reasons=issues,
        executable_volume=min(call.ask_volume, put.ask_volume),
        break_even=finite_or_none(upper_break_even),
        lower_break_even=finite_or_none(lower_break_even),
        upper_break_even=finite_or_none(upper_break_even),
        total_premium=finite_or_none(total_premium),
        max_loss=finite_or_none(total_premium + max(exercise_cost, put_exercise_cost)),
        downside_max_profit=finite_or_none(downside_max_profit),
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
            analyze_covered_call(option, request.underlying, request.pricing)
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
                request.pricing,
            )
            for index, long_call in enumerate(calls)
            for short_call in calls[index + 1 :]
            if short_call.strike_price > long_call.strike_price
        ]

    if request.strategy == "bear-call-spread":
        return [
            analyze_bear_call_spread(
                short_call,
                long_call,
                request.underlying,
                request.pricing,
            )
            for index, short_call in enumerate(calls)
            for long_call in calls[index + 1 :]
            if long_call.strike_price > short_call.strike_price
        ]

    puts_by_strike = {
        option.strike_price: option
        for option in rows
        if option.type == "put"
    }
    if request.strategy == "long-straddle":
        return [
            analyze_long_straddle(
                call,
                puts_by_strike[call.strike_price],
                request.underlying,
            )
            for call in calls
            if call.strike_price in puts_by_strike
        ]

    return [
        analyze_conversion(call, puts_by_strike[call.strike_price], request.underlying)
        for call in calls
        if call.strike_price in puts_by_strike
    ]
