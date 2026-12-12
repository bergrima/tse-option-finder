from __future__ import annotations

import math
import unittest

from financial_service.domain import (
    analyze,
    analyze_bull_call_spread,
    analyze_conversion,
    analyze_covered_call,
    annualized_return,
    asset_fees,
)
from financial_service.models import (
    AnalyzeRequest,
    OptionRow,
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
                                           spot=28_400, asset_kind=kind)
                bought = analyze_conversion(call, put, base)
                held = analyze_conversion(call, put,
                    base.model_copy(update={"has_existing_position": True}))
                investment = 28_500 + 28_500 * buy_fee + 500.515 - 998.97
                proceeds = 30_000 - 15 - 30_000 * tax
                self.assertAlmostEqual(bought.net_investment, investment)
                self.assertAlmostEqual(bought.maturity_proceeds, proceeds)
                self.assertAlmostEqual(bought.profit, proceeds - investment)
                self.assertEqual(bought.underlying_reference_price, 28_500)
                self.assertEqual(held.underlying_reference_price, 28_500)
                held_investment = 28_500 + 500.515 - 998.97
                self.assertAlmostEqual(held.net_investment, held_investment)
                self.assertAlmostEqual(held.profit or 0, proceeds - held_investment)
                self.assertGreater(held.ytm_percent or 0, bought.ytm_percent or 0)
                self.assertEqual(bought.executable_volume, 10)
                self.assertEqual(held.executable_volume, 80)
                self.assertAlmostEqual(bought.ytm_percent,
                    ((proceeds / investment) ** (365 / 30) - 1) * 100)

    def test_held_conversion_uses_valid_ask_with_small_volume_and_no_last_price(self) -> None:
        call = option(option_id="c", kind="call", strike=10_500, bid=600, ask=620)
        put = option(option_id="p", kind="put", strike=10_500, bid=380, ask=400)
        base = UnderlyingExecution(ask=10_100, ask_volume=400, spot=0, asset_kind="stock")
        bought = analyze_conversion(call, put, base)
        held = analyze_conversion(call, put, base.model_copy(update={"has_existing_position": True}))
        self.assertFalse(bought.active_trading)
        self.assertEqual(bought.executable_volume, 0)
        self.assertTrue(held.active_trading)
        self.assertEqual(held.executable_volume, 80)
        self.assertEqual(held.underlying_reference_price, 10_100)
        self.assertAlmostEqual((bought.net_investment or 0) - (held.net_investment or 0), 10_100 * 0.003712)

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
                         lambda base: analyze_covered_call(call, base)):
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
                result = analyze_covered_call(call, base)
                self.assertEqual(result.executable_volume, expected)
                self.assertEqual(result.active_trading, expected > 0)

    def test_chart_costs_reconcile_covered_call_table(self) -> None:
        result = analyze_covered_call(
            option(option_id="c", kind="call", strike=11_000, bid=500, ask=520),
            self.underlying)
        chart_profit = 11_000 - result.entry_cost - result.short_exercise_cost
        self.assertAlmostEqual(chart_profit / result.break_even * 100,
                               result.max_return_percent)

    def test_covered_call_uses_owned_cost_basis_without_new_buy_fee(self) -> None:
        call = option(option_id="c", kind="call", strike=11_000, bid=500, ask=520)
        held = self.underlying.model_copy(update={"has_existing_position": True, "owned_cost_basis": 8_000})
        result = analyze_covered_call(call, held)
        premium = 500 * (1 - 0.00103)
        self.assertAlmostEqual(result.break_even, 8_000 - premium)
        self.assertAlmostEqual(result.underlying_reference_price, 10_000)
        self.assertAlmostEqual(result.max_return_percent,
                               (11_000 - result.short_exercise_cost - result.break_even) / result.break_even * 100)
        without_basis = analyze_covered_call(call, self.underlying.model_copy(update={"has_existing_position": True}))
        self.assertAlmostEqual(without_basis.break_even, 10_000 - premium)

    def test_covered_call_caps_volume_to_free_underlying_units(self) -> None:
        call = option(option_id="call", kind="call", strike=11_000, bid=500, ask=510)
        held = self.underlying.model_copy(update={"has_existing_position": True, "owned_underlying_units": 2_500})
        result = analyze_covered_call(call, held)
        self.assertTrue(result.active_trading)
        self.assertEqual(result.executable_volume, 2)
        missing = analyze_covered_call(call, held.model_copy(update={"owned_underlying_units": 999}))
        self.assertFalse(missing.active_trading)
        self.assertEqual(missing.executable_volume, 0)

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
        )
        self.assertTrue(result.active_trading)
        self.assertNotIn("دارایی پایه", " ".join(result.inactive_reasons))
        self.assertEqual(result.underlying_reference_price, 10_000)
        self.assertAlmostEqual(result.break_even, 9_500.515)

    def test_held_covered_call_matches_conversion_pricing_and_settlement(self) -> None:
        call = option(option_id="call", kind="call", strike=11_000, bid=500, ask=520)
        put = option(option_id="put", kind="put", strike=11_000, bid=300, ask=400)
        for asset_kind, buy_fee, tax in [("stock", 0.003712, 0.005), ("equity-etf", 0.002245, 0)]:
            for volume, blocked, spot, reference in [
                (1, "", 0, 10_100),
                (0, "", 10_000, 10_000),
                (1000, "صف خرید", 10_000, 10_000),
            ]:
                with self.subTest(asset_kind=asset_kind, volume=volume, blocked=blocked):
                    base = UnderlyingExecution(ask=10_100, ask_volume=volume, spot=spot,
                        asset_kind=asset_kind, has_existing_position=True, buy_blocked_reason=blocked)
                    covered = analyze_covered_call(call, base)
                    conversion = analyze_conversion(call, put, base)
                    self.assertTrue(covered.active_trading)
                    self.assertEqual(covered.executable_volume, call.bid_volume)
                    self.assertEqual(covered.underlying_reference_price, reference)
                    self.assertEqual(covered.underlying_reference_price, conversion.underlying_reference_price)
                    self.assertAlmostEqual(covered.break_even, reference - 499.485)
                    self.assertAlmostEqual(covered.break_even, conversion.net_investment - 400.412)
                    self.assertAlmostEqual(covered.short_exercise_cost, 11_000 * (0.0005 + tax))
                    self.assertAlmostEqual(11_000 - covered.short_exercise_cost, conversion.maturity_proceeds)

    def test_covered_call_without_a_valid_underlying_reference_has_no_return(self) -> None:
        call = option(option_id="call", kind="call", strike=11_000, bid=500, ask=520)
        for held, spot in [(False, 10_000), (True, 0)]:
            base = UnderlyingExecution(ask=10_100, ask_volume=0, spot=spot,
                asset_kind="stock", has_existing_position=held)
            result = analyze_covered_call(call, base)
            self.assertFalse(result.active_trading)
            self.assertIsNone(result.underlying_reference_price)
            self.assertIsNone(result.max_return_percent)
            self.assertEqual(result.executable_volume, 0)

    def test_bull_call_spread_table_uses_settlement_profit_and_entry_loss(self) -> None:
        long_call = option(option_id="call-1400", kind="call", strike=1_400,
                           bid=46, ask=47)
        short_call = option(option_id="call-1500", kind="call", strike=1_500,
                            bid=10, ask=11)
        for asset_kind, short_exercise_cost in [("stock", 8.25), ("equity-etf", 0.75)]:
            with self.subTest(asset_kind=asset_kind):
                underlying = self.underlying.model_copy(update={"asset_kind": asset_kind})
                result = analyze_bull_call_spread(long_call, short_call, underlying)
                entry_debit = 37.05871
                settlement_profit = 100 - entry_debit - 0.70 - short_exercise_cost
                risk_reward = settlement_profit / entry_debit

                self.assertAlmostEqual(result.max_loss, entry_debit)
                self.assertAlmostEqual(result.risk_reward, risk_reward)
                self.assertAlmostEqual(result.max_return_percent, risk_reward * 100)
                self.assertAlmostEqual(result.ytm_percent,
                                       annualized_return(1 + risk_reward, long_call.days_to_maturity))
                self.assertAlmostEqual(result.break_even, 1_437.75871)
                self.assertAlmostEqual(result.long_exercise_cost, 0.70)
                self.assertAlmostEqual(result.short_exercise_cost, short_exercise_cost)

    def test_bull_call_spread_activity_only_uses_entry_orders(self) -> None:
        long_call = option(option_id="long", kind="call", strike=1_400, bid=0, ask=47)
        short_call = option(option_id="short", kind="call", strike=1_500, bid=10, ask=0)
        result = analyze_bull_call_spread(long_call, short_call, self.underlying)
        self.assertTrue(result.active_trading)
        self.assertEqual(result.inactive_reasons, [])

        no_entry_volume = short_call.model_copy(update={"bid_volume": 0})
        result = analyze_bull_call_spread(long_call, no_entry_volume, self.underlying)
        self.assertFalse(result.active_trading)
        self.assertEqual(result.executable_volume, 0)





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

    def test_conversion_cash_margin_increases_committed_capital_not_profit(self) -> None:
        call = option(option_id="call", kind="call", strike=10_500, bid=600, ask=620)
        put = option(option_id="put", kind="put", strike=10_500, bid=380, ask=400)
        covered = analyze_conversion(call, put, self.underlying)
        cash_secured = analyze_conversion(
            call,
            put,
            self.underlying.model_copy(update={
                "cash_margin_required": True,
                "margin_reference_price": 10_000,
            }),
        )

        expected_risk = 1_510_000
        expected_initial_margin = 600 * 1000 + expected_risk
        expected_capital = (cash_secured.net_investment or 0) * 1000 + expected_initial_margin
        expected_profit = (cash_secured.profit or 0) * 1000

        self.assertEqual(covered.initial_margin, 0)
        self.assertEqual(covered.margin_cash_top_up, 0)
        self.assertAlmostEqual(covered.capital_required or 0, (covered.net_investment or 0) * 1000)
        self.assertEqual(cash_secured.margin_cash_top_up, expected_risk)
        self.assertEqual(cash_secured.initial_margin, expected_initial_margin)
        self.assertAlmostEqual(cash_secured.capital_required or 0, expected_capital)
        self.assertAlmostEqual(cash_secured.profit_per_contract or 0, expected_profit)
        self.assertAlmostEqual(
            cash_secured.return_on_committed_capital_percent or 0,
            expected_profit / expected_capital * 100,
        )
        self.assertEqual(cash_secured.profit, covered.profit)
        self.assertLess(
            cash_secured.return_on_committed_capital_percent or 0,
            covered.return_on_committed_capital_percent or 0,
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
        self.assertEqual(result.underlying_reference_price, 10_000)
        expected = 10_000 + 400 * (1 + 0.00103) - 600 * (1 - 0.00103)
        self.assertAlmostEqual(result.net_investment or 0, expected)
        bought = analyze_conversion(call, put, existing.model_copy(update={"has_existing_position": False}))
        self.assertFalse(bought.active_trading)
        self.assertIsNone(bought.underlying_reference_price)
        self.assertIsNone(bought.ytm_percent)
        missing_prices = analyze_conversion(call, put, existing.model_copy(update={"spot": 0}))
        self.assertFalse(missing_prices.active_trading)
        self.assertEqual(missing_prices.executable_volume, 0)
        self.assertIsNone(missing_prices.underlying_reference_price)

    def test_conversion_equal_call_and_put_counts_have_no_contingent_put_profit(self) -> None:
        call = option(option_id="c", kind="call", strike=10_500, bid=600, ask=620)
        put = option(option_id="p", kind="put", strike=10_500, bid=380, ask=400)
        result = analyze_conversion(call, put, self.underlying, 2, 2)

        entry_per_unit = 10_000 * (1 + 0.003712) + 400 * (1 + 0.00103) - 600 * (1 - 0.00103)
        proceeds_per_unit = 10_500 * (1 - 0.0005 - 0.005)
        self.assertAlmostEqual(result.total_net_investment or 0, entry_per_unit * 2_000)
        self.assertAlmostEqual(result.guaranteed_maturity_proceeds or 0, proceeds_per_unit * 2_000)
        self.assertAlmostEqual(result.minimum_profit or 0, (proceeds_per_unit - entry_per_unit) * 2_000)
        self.assertEqual(result.maximum_extra_put_profit, 0)
        self.assertEqual(result.maximum_profit, result.minimum_profit)
        self.assertEqual(result.covered_underlying_units, 2_000)

    def test_conversion_extra_put_separates_floor_from_itm_upside(self) -> None:
        call = option(option_id="c", kind="call", strike=10_500, bid=600, ask=620)
        put = option(option_id="p", kind="put", strike=10_500, bid=380, ask=400)
        equal = analyze_conversion(call, put, self.underlying, 1, 1)
        extra = analyze_conversion(call, put, self.underlying, 1, 2)

        extra_entry = 400 * 1_000 * (1 + 0.00103)
        extra_at_zero = 10_500 * 1_000 * (1 - 0.0005 - 0.005)
        self.assertAlmostEqual(extra.extra_put_entry_cost or 0, extra_entry)
        self.assertAlmostEqual(extra.minimum_profit or 0, (equal.minimum_profit or 0) - extra_entry)
        self.assertAlmostEqual(extra.maximum_extra_put_profit or 0, extra_at_zero)
        self.assertAlmostEqual(extra.maximum_profit or 0, (extra.minimum_profit or 0) + extra_at_zero)
        self.assertEqual(extra.initial_margin, equal.initial_margin)
        self.assertLess(extra.minimum_return_percent or 0, equal.minimum_return_percent or 0)

    def test_conversion_extra_put_cost_can_make_guaranteed_floor_negative(self) -> None:
        call = option(option_id="c", kind="call", strike=10_500, bid=600, ask=620)
        expensive_put = option(option_id="p", kind="put", strike=10_500, bid=2_900, ask=3_000)
        result = analyze_conversion(call, expensive_put, self.underlying, 1, 2)
        self.assertLess(result.minimum_profit or 0, 0)
        self.assertLess(result.minimum_return_percent or 0, 0)
        self.assertIsNotNone(result.minimum_ytm_percent)
        self.assertGreater(result.maximum_extra_put_profit or 0, 0)

    def test_conversion_validates_requested_liquidity_contract_size_and_share_cover(self) -> None:
        call = option(option_id="c", kind="call", strike=10_500, bid=600, ask=620)
        put = option(option_id="p", kind="put", strike=10_500, bid=380, ask=400)
        insufficient_put = analyze_conversion(call, put.model_copy(update={"ask_volume": 1}), self.underlying, 1, 2)
        self.assertFalse(insufficient_put.active_trading)
        self.assertIn("Put", " ".join(insufficient_put.inactive_reasons))

        insufficient_stock = analyze_conversion(
            call, put,
            self.underlying.model_copy(update={"has_existing_position": True, "owned_underlying_units": 999}),
            1, 2,
        )
        self.assertFalse(insufficient_stock.active_trading)
        self.assertIn("پوشش", " ".join(insufficient_stock.inactive_reasons))

        mismatch = analyze_conversion(call, put.model_copy(update={"contract_size": 500}), self.underlying, 1, 2)
        self.assertFalse(mismatch.active_trading)
        self.assertIn("اندازه قرارداد", " ".join(mismatch.inactive_reasons))
