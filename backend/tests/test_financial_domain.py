from __future__ import annotations

import math
import unittest

from financial_service.domain import (
    analyze_bull_call_spread,
    analyze_conversion,
    analyze_covered_call,
    black_scholes_call,
    historical_volatility,
)
from financial_service.models import (
    HistoricalVolatilityRequest,
    OptionRow,
    PricingAssumptions,
    UnderlyingExecution,
)


def option(
    *,
    option_id: str,
    kind: str,
    strike: float,
    bid: float,
    ask: float,
) -> OptionRow:
    return OptionRow.model_validate(
        {
            "id": option_id,
            "ticker": option_id,
            "type": kind,
            "underlying": "TEST",
            "underlyingInsCode": "1234567890",
            "market": "بورس",
            "lastPrice": (bid + ask) / 2,
            "bid": bid,
            "bidVolume": 100,
            "ask": ask,
            "askVolume": 80,
            "strikePrice": strike,
            "daysToMaturity": 30,
            "maturity": "2026/11/09",
            "maturityJalali": "1405/08/18",
            "openInterest": 1000,
            "volume": 50,
            "underlyingLast": 10_000,
            "underlyingYesterday": 9_900,
        }
    )


class FinancialDomainTests(unittest.TestCase):
    def setUp(self) -> None:
        self.underlying = UnderlyingExecution(
            ask=10_000,
            ask_volume=10_000,
            spot=10_000,
            is_etf=False,
        )

    def test_covered_call_returns_finite_metrics(self) -> None:
        result = analyze_covered_call(
            option(
                option_id="call-11000",
                kind="call",
                strike=11_000,
                bid=500,
                ask=520,
            ),
            self.underlying,
            None,
        )
        self.assertTrue(result.active_trading)
        self.assertIsNotNone(result.break_even)
        self.assertIsNotNone(result.ytm_percent)

    def test_existing_underlying_keeps_covered_call_active_without_ask(self) -> None:
        existing = UnderlyingExecution(
            ask=0,
            ask_volume=0,
            spot=10_000,
            is_etf=False,
            has_existing_position=True,
        )
        result = analyze_covered_call(
            option(
                option_id="call-existing",
                kind="call",
                strike=11_000,
                bid=500,
                ask=520,
            ),
            existing,
            None,
        )
        self.assertTrue(result.active_trading)
        self.assertNotIn("دارایی پایه", " ".join(result.inactive_reasons))
        self.assertAlmostEqual(result.break_even or 0, 9_500.515)

    def test_bull_call_spread_has_bounded_loss(self) -> None:
        result = analyze_bull_call_spread(
            option(
                option_id="call-10000",
                kind="call",
                strike=10_000,
                bid=700,
                ask=720,
            ),
            option(
                option_id="call-11000",
                kind="call",
                strike=11_000,
                bid=300,
                ask=320,
            ),
            self.underlying,
            None,
        )
        self.assertIsNotNone(result.max_loss)
        self.assertGreaterEqual(result.max_loss or 0, 0)

    def test_conversion_locks_strike_before_costs(self) -> None:
        call = option(
            option_id="call",
            kind="call",
            strike=10_500,
            bid=600,
            ask=620,
        )
        put = option(
            option_id="put",
            kind="put",
            strike=10_500,
            bid=380,
            ask=400,
        )
        result = analyze_conversion(call, put, self.underlying)
        self.assertIsNotNone(result.maturity_proceeds)
        self.assertIsNotNone(result.net_investment)
        self.assertAlmostEqual(
            result.profit or 0,
            (result.maturity_proceeds or 0) - (result.net_investment or 0),
        )

    def test_existing_underlying_keeps_conversion_active_without_ask(self) -> None:
        existing = UnderlyingExecution(
            ask=0,
            ask_volume=0,
            spot=10_000,
            is_etf=False,
            has_existing_position=True,
        )
        call = option(
            option_id="call-existing",
            kind="call",
            strike=10_500,
            bid=600,
            ask=620,
        )
        put = option(
            option_id="put-existing",
            kind="put",
            strike=10_500,
            bid=380,
            ask=400,
        )
        result = analyze_conversion(call, put, existing)
        self.assertTrue(result.active_trading)
        expected = 10_000 + 400 * (1 + 0.00103) - 600 * (1 - 0.00103)
        self.assertAlmostEqual(result.net_investment or 0, expected)

    def test_black_scholes_call_is_positive(self) -> None:
        value = black_scholes_call(
            spot=100,
            strike=100,
            years=1,
            pricing=PricingAssumptions(
                risk_free_rate=0.05,
                volatility=0.2,
                dividend_yield=0,
            ),
        )
        self.assertTrue(math.isfinite(value))
        self.assertGreater(value, 0)

    def test_historical_volatility_annualizes_log_returns(self) -> None:
        result = historical_volatility(
            HistoricalVolatilityRequest(
                observations=[
                    {"closing": 100 + index, "previous": 99 + index}
                    for index in range(1, 31)
                ]
            )
        )
        self.assertEqual(result.observations, 30)
        self.assertGreater(result.volatility_percent, 0)


if __name__ == "__main__":
    unittest.main()
