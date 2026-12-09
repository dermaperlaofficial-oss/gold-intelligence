"""Horario del oro ajustado automáticamente al horario de verano de Nueva York (v0.2.2)."""
import unittest
from datetime import datetime, timezone

from goldintel.markethours import (before_weekend, is_expected_gap, market_open, near_session_end,
                                   ny_offset_hours, trading_day_key, trading_week_key)


def T(y, mo, d, h, mi=0):
    return int(datetime(y, mo, d, h, mi, tzinfo=timezone.utc).timestamp())


class TestDST(unittest.TestCase):
    def test_offsets(self):
        self.assertEqual(ny_offset_hours(T(2026, 12, 9, 22)), -5)     # diciembre: EST
        self.assertEqual(ny_offset_hours(T(2026, 7, 1, 12)), -4)      # julio: EDT

    def test_transitions_2026(self):
        # 2026: empieza el domingo 8 de marzo 07:00 UTC; termina el domingo 1 de noviembre 06:00 UTC
        self.assertEqual(ny_offset_hours(T(2026, 3, 8, 6, 59)), -5)
        self.assertEqual(ny_offset_hours(T(2026, 3, 8, 7)), -4)
        self.assertEqual(ny_offset_hours(T(2026, 11, 1, 5, 59)), -4)
        self.assertEqual(ny_offset_hours(T(2026, 11, 1, 6)), -5)

    def test_transitions_other_years(self):
        for y, mar, nov in ((2025, 9, 2), (2027, 14, 7), (2028, 12, 5), (2099, 8, 1)):
            self.assertEqual(ny_offset_hours(T(y, 3, mar, 7)), -4, y)
            self.assertEqual(ny_offset_hours(T(y, 3, mar, 6, 59)), -5, y)
            self.assertEqual(ny_offset_hours(T(y, 11, nov, 6)), -5, y)


class TestWinterSchedule(unittest.TestCase):
    """Diciembre 2026: pausa 22:00–23:00 UTC = 19:00–20:00 en Buenos Aires."""

    def test_daily_break(self):
        self.assertTrue(market_open(T(2026, 12, 9, 21, 55)))    # 18:55 BA
        self.assertFalse(market_open(T(2026, 12, 9, 22)))       # 19:00 BA
        self.assertFalse(market_open(T(2026, 12, 9, 22, 55)))
        self.assertTrue(market_open(T(2026, 12, 9, 23)))        # 20:00 BA

    def test_weekend(self):
        self.assertTrue(market_open(T(2026, 12, 11, 21, 55)))   # viernes 18:55 BA
        self.assertFalse(market_open(T(2026, 12, 11, 22)))      # viernes 19:00 BA: cierre
        self.assertFalse(market_open(T(2026, 12, 12, 15)))      # sábado
        self.assertFalse(market_open(T(2026, 12, 13, 22, 55)))  # domingo 19:55 BA
        self.assertTrue(market_open(T(2026, 12, 13, 23)))       # domingo 20:00 BA: reapertura

    def test_session_end_and_weekend_close(self):
        self.assertFalse(near_session_end(T(2026, 12, 9, 21, 40)))
        self.assertTrue(near_session_end(T(2026, 12, 9, 21, 45)))    # 16:45 NY
        self.assertFalse(near_session_end(T(2026, 12, 9, 23)))       # reapertura
        self.assertTrue(before_weekend(T(2026, 12, 11, 21, 45)))
        self.assertFalse(before_weekend(T(2026, 12, 10, 21, 45)))

    def test_trading_day_and_week(self):
        self.assertEqual(trading_day_key(T(2026, 12, 9, 21, 55)), "2026-12-09")
        self.assertEqual(trading_day_key(T(2026, 12, 9, 23)), "2026-12-10")      # reapertura = día siguiente
        self.assertEqual(trading_day_key(T(2026, 12, 13, 23)), "2026-12-14")     # domingo noche = lunes
        self.assertEqual(trading_week_key(T(2026, 12, 13, 23)), trading_week_key(T(2026, 12, 18, 21)))

    def test_weekend_gap_expected(self):
        self.assertTrue(is_expected_gap(T(2026, 12, 11, 21, 55), T(2026, 12, 13, 23)))
        self.assertFalse(is_expected_gap(T(2026, 12, 11, 20, 55), T(2026, 12, 13, 23)))


class TestSummerSchedule(unittest.TestCase):
    """Julio 2026: pausa 21:00–22:00 UTC = 18:00–19:00 en Buenos Aires."""

    def test_daily_break(self):
        self.assertTrue(market_open(T(2026, 7, 8, 20, 55)))
        self.assertFalse(market_open(T(2026, 7, 8, 21)))
        self.assertTrue(market_open(T(2026, 7, 8, 22)))

    def test_weekend_and_session_end(self):
        self.assertFalse(market_open(T(2026, 7, 10, 21)))       # viernes cierre 21:00 UTC
        self.assertFalse(market_open(T(2026, 7, 12, 21, 55)))
        self.assertTrue(market_open(T(2026, 7, 12, 22)))        # domingo reapertura 22:00 UTC
        self.assertTrue(near_session_end(T(2026, 7, 8, 20, 45)))
        self.assertTrue(before_weekend(T(2026, 7, 10, 20, 45)))

    def test_trading_day(self):
        self.assertEqual(trading_day_key(T(2026, 7, 8, 22)), "2026-07-09")


if __name__ == "__main__":
    unittest.main()
