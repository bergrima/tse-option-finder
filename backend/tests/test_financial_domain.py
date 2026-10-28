from __future__ import annotations

import math
import unittest

from financial_service.domain import (
    analyze_bear_call_spread,
    analyze_bull_call_spread,
    analyze_conversion,
    analyze_covered_call,
    analyze_long_straddle,
    annualized_return,
    asset_fees,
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
    market: str = "بورس",
) -> OptionRow:
    return OptionRow.model_validate(
        {
            "id": option_id,
            "ticker": option_id,
            "type": kind,
            "underlying": "TEST",
            "underlyingInsCode": "1234567890",
            "market": market,
            "contractSize": 1000,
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
            asset_kind="stock",
        )

    def test_asset_kind_selects_the_correct_buy_fee_and_tax(self) -> None:
        expected = {
            "stock": (0.003712, 0.005),
            "equity-etf": (0.002245, 0),
            "mixed-etf": (0.001175, 0),
            "fixed-income-etf": (0.00036875, 0),
            "commodity-etf": (0.0012, 0),
        }
        for asset_kind, fees in expected.items():
            with self.subTest(asset_kind=asset_kind):
                self.assertEqual(asset_fees(asset_kind), fees)

    def test_conversion_example_and_existing_asset_reconciliation(self) -> None:
        call = option(option_id="c", kind="call", strike=30_000, bid=1000, ask=1010)
        put = option(option_id="p", kind="put", strike=30_000, bid=490, ask=500)
        for kind, buy_fee, tax in [("stock", 0.003712, 0.005),
                                   ("equity-etf", 0.002245, 0)]:
            with self.subTest(kind=kind):
                base = UnderlyingExecution(ask=28_500, ask_volume=10_000,
                                           spot=28_500, asset_kind=kind)
                bought = analyze_conversion(call, put, base)
                held = analyze_conversion(call, put,
                    base.model_copy(update={"has_existing_position": True}))
                investment = 28_500 + 28_500 * buy_fee + 500.515 - 998.97
                proceeds = 30_000 - 15 - 30_000 * tax
                self.assertAlmostEqual(bought.net_investment, investment)
                self.assertAlmostEqual(bought.maturity_proceeds, proceeds)
                self.assertAlmostEqual(bought.profit, proceeds - investment)
                self.assertAlmostEqual(bought.net_investment - held.net_investment,
                                       28_500 * buy_fee)
                self.assertAlmostEqual(bought.ytm_percent,
                    ((proceeds / investment) ** (365 / 30) - 1) * 100)

    def test_conversion_rejects_different_strikes(self) -> None:
        with self.assertRaises(ValueError):
            analyze_conversion(
                option(option_id="c", kind="call", strike=30_000, bid=1000, ask=1010),
                option(option_id="p", kind="put", strike=31_000, bid=490, ask=500),
                self.underlying)

    def test_buy_queue_blocks_new_purchase_but_not_existing_holding(self) -> None:
        call = option(option_id="c", kind="call", strike=320_000, bid=41_000, ask=42_000)
        put = option(option_id="p", kind="put", strike=320_000, bid=9_000, ask=13_100)
        blocked = UnderlyingExecution(ask=0, ask_volume=0, spot=334_300,
            asset_kind="stock", buy_blocked_reason="دارایی پایه صف خرید است")
        for strategy in (lambda base: analyze_conversion(call, put, base),
                         lambda base: analyze_covered_call(call, base, None)):
            result = strategy(blocked)
            self.assertFalse(result.active_trading)
            self.assertIn("دارایی پایه صف خرید است", result.inactive_reasons)
            self.assertEqual(result.executable_volume, 0)
            self.assertIsNone(result.ytm_percent)
            held = strategy(blocked.model_copy(update={"has_existing_position": True}))
            self.assertTrue(held.active_trading)
            self.assertGreater(held.executable_volume, 0)

    def test_underlying_volume_caps_whole_contract_capacity(self) -> None:
        call = option(option_id="c", kind="call", strike=11_000, bid=500, ask=520)
        for shares, expected in [(400, 0), (1000, 1), (2500, 2)]:
            with self.subTest(shares=shares):
                base = self.underlying.model_copy(update={"ask_volume": shares})
                result = analyze_covered_call(call, base, None)
                self.assertEqual(result.executable_volume, expected)
                self.assertEqual(result.active_trading, expected > 0)

    def test_chart_costs_reconcile_covered_call_table(self) -> None:
        result = analyze_covered_call(
            option(option_id="c", kind="call", strike=11_000, bid=500, ask=520),
            self.underlying, None)
        chart_profit = 11_000 - result.entry_cost - result.short_exercise_cost
        self.assertAlmostEqual(chart_profit / result.break_even * 100,
                               result.max_return_percent)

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
            asset_kind="stock",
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

    def test_bear_call_spread_has_credit_and_bounded_loss(self) -> None:
        result = analyze_bear_call_spread(
            option(
                option_id="call-short-10000",
                kind="call",
                strike=10_000,
                bid=700,
                ask=720,
            ),
            option(
                option_id="call-long-11000",
                kind="call",
                strike=11_000,
                bid=300,
                ask=320,
            ),
            self.underlying,
            None,
        )
        expected_credit = 700 * (1 - 0.00103) - 320 * (1 + 0.00103)
        expected_exercise_costs = 10_000 * (0.0005 + 0.005) + 11_000 * 0.0005
        self.assertTrue(result.active_trading)
        self.assertAlmostEqual(result.profit or 0, expected_credit)
        self.assertAlmostEqual(
            result.break_even or 0,
            10_000 + expected_credit - 10_000 * (0.0005 + 0.005),
        )
        self.assertAlmostEqual(
            result.max_loss or 0,
            1_000 - expected_credit + expected_exercise_costs,
        )
        self.assertAlmostEqual(
            result.max_return_percent or 0,
            expected_credit / (result.max_loss or 1) * 100,
        )

    def test_extreme_annualized_return_does_not_overflow(self) -> None:
        self.assertTrue(math.isinf(annualized_return(1e100, 1)))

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
        expected_proceeds = 10_500 * (1 - 0.0005 - 0.005)
        expected_ytm = annualized_return(
            expected_proceeds / (result.net_investment or 1),
            call.days_to_maturity,
        )
        self.assertAlmostEqual(result.maturity_proceeds or 0, expected_proceeds)
        self.assertAlmostEqual(result.ytm_percent or 0, expected_ytm)
        self.assertAlmostEqual(
            result.profit or 0,
            (result.maturity_proceeds or 0) - (result.net_investment or 0),
        )

    def test_ifb_option_buy_uses_ifb_fee(self) -> None:
        call = option(
            option_id="call-ifb",
            kind="call",
            strike=10_500,
            bid=600,
            ask=620,
            market="فرابورس",
        )
        put = option(
            option_id="put-ifb",
            kind="put",
            strike=10_500,
            bid=380,
            ask=400,
            market="فرابورس",
        )
        result = analyze_conversion(call, put, self.underlying)
        expected = (
            10_000 * (1 + 0.003712)
            + 400 * (1 + 0.00102)
            - 600 * (1 - 0.00103)
        )
        self.assertAlmostEqual(result.net_investment or 0, expected)

    def test_equity_etf_uses_etf_fee_and_no_transfer_tax(self) -> None:
        etf = UnderlyingExecution(
            ask=10_000,
            ask_volume=10_000,
            spot=10_000,
            asset_kind="equity-etf",
        )
        call = option(
            option_id="call-etf",
            kind="call",
            strike=10_500,
            bid=600,
            ask=620,
        )
        put = option(
            option_id="put-etf",
            kind="put",
            strike=10_500,
            bid=380,
            ask=400,
        )
        result = analyze_conversion(call, put, etf)
        expected_investment = (
            10_000 * (1 + 0.002245)
            + 400 * (1 + 0.00103)
            - 600 * (1 - 0.00103)
        )
        self.assertAlmostEqual(result.net_investment or 0, expected_investment)
        self.assertAlmostEqual(
            result.maturity_proceeds or 0,
            10_500 * (1 - 0.0005),
        )

    def test_conversion_does_not_publish_ytm_without_underlying_price(self) -> None:
        missing_underlying = UnderlyingExecution(
            ask=0,
            ask_volume=0,
            spot=0,
            asset_kind="stock",
        )
        result = analyze_conversion(
            option(
                option_id="call-missing-underlying",
                kind="call",
                strike=10_500,
                bid=600,
                ask=620,
            ),
            option(
                option_id="put-missing-underlying",
                kind="put",
                strike=10_500,
                bid=380,
                ask=400,
            ),
            missing_underlying,
        )
        self.assertFalse(result.active_trading)
        self.assertIsNone(result.net_investment)
        self.assertIsNone(result.return_percent)
        self.assertIsNone(result.ytm_percent)

    def test_long_straddle_has_two_break_evens_and_limited_loss(self) -> None:
        call = option(
            option_id="call-straddle",
            kind="call",
            strike=10_000,
            bid=490,
            ask=500,
        )
        put = option(
            option_id="put-straddle",
            kind="put",
            strike=10_000,
            bid=390,
            ask=400,
        )
        result = analyze_long_straddle(call, put, self.underlying)
        expected_premium = (500 + 400) * (1 + 0.00103)
        expected_exercise_cost = 10_000 * 0.0005
        self.assertTrue(result.active_trading)
        self.assertAlmostEqual(result.total_premium or 0, expected_premium)
        self.assertAlmostEqual(result.max_loss or 0, expected_premium + 55)
        self.assertAlmostEqual(
            result.lower_break_even or 0,
            10_000 - expected_premium - 55,
        )
        self.assertAlmostEqual(
            result.upper_break_even or 0,
            10_000 + expected_premium + expected_exercise_cost,
        )

    def test_existing_underlying_keeps_conversion_active_without_ask(self) -> None:
        existing = UnderlyingExecution(
            ask=0,
            ask_volume=0,
            spot=10_000,
            asset_kind="stock",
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
