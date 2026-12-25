import os
import tempfile
import unittest
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal as D
from pathlib import Path
from unittest.mock import patch

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import Session

from backend.alerts import AlertInput, create_alert
from backend.models import PaperAccount, PaperFill, PaperTrade, StrategyConfig, User
from backend.paper_ledger import Fill
from backend.paper_store import record_fill


class PaperStoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        url = "sqlite:///" + str(Path(self.tmp.name, "test.sqlite")).replace("\\", "/")
        with patch.dict(os.environ, {"DATABASE_URL": url}):
            command.upgrade(Config("alembic.ini"), "head")
        self.engine = create_engine(url)
        @event.listens_for(self.engine, "connect")
        def enable_fk(connection, record):
            connection.execute("PRAGMA foreign_keys=ON")
        self.user, self.other, self.config, self.account, self.trade = (uuid.uuid4() for _ in range(5))
        self.now = datetime.now(timezone.utc)
        with Session(self.engine) as session, session.begin():
            session.add_all([User(id=self.user, auth_identity="one"), User(id=self.other, auth_identity="two")])
            session.flush()
            session.add(StrategyConfig(id=self.config, user_id=self.user, version=1, parameters={}))
            session.flush()
            signal = AlertInput(self.user, self.config, "NSE_FO|test", "bar", "CALL", self.now,
                                self.now + timedelta(minutes=1), D("18"), D("22"), D("20"),
                                D("15"), D("25"), 1, {})
            alert = create_alert(session, signal)
            session.add(PaperAccount(id=self.account, user_id=self.user, starting_capital=D("1000"), cash=D("1000")))
            session.flush()
            session.add(PaperTrade(id=self.trade, user_id=self.user, account_id=self.account,
                                   alert_id=alert.id, instrument_key=alert.instrument_key))

    def tearDown(self):
        self.engine.dispose()
        self.tmp.cleanup()

    def fill(self, session, fill, event_id=None, user_id=None, filled_at=None):
        return record_fill(session, user_id=user_id or self.user, account_id=self.account,
                           trade_id=self.trade, event_id=event_id or uuid.uuid4(),
                           fill=fill, filled_at=filled_at or self.now)

    def test_fills_reconcile_and_retry_is_idempotent(self):
        event_id = uuid.uuid4()
        buy = Fill("BUY", 10, D("20"), D("5"))
        with Session(self.engine) as session, session.begin():
            original = self.fill(session, buy, event_id)
            self.assertEqual(self.fill(session, buy, event_id).id, original.id)
            self.fill(session, Fill("SELL", 4, D("25"), D("2")))
            self.fill(session, Fill("SELL", 6, D("21"), D("1")))
        with Session(self.engine) as session:
            account, trade = session.get(PaperAccount, self.account), session.get(PaperTrade, self.trade)
            self.assertEqual((account.cash, trade.realized_pnl, trade.quantity, trade.status),
                             (D("1018"), D("18"), 0, "closed"))
            self.assertEqual(len(session.scalars(select(PaperFill)).all()), 3)

    def test_failed_and_cross_user_fills_do_not_change_account(self):
        with self.assertRaises(LookupError), Session(self.engine) as session, session.begin():
            self.fill(session, Fill("BUY", 1, D("20"), D("0")), user_id=self.other)
        with self.assertRaises(ValueError), Session(self.engine) as session, session.begin():
            self.fill(session, Fill("BUY", 100, D("20"), D("0")))
        with Session(self.engine) as session:
            self.assertEqual(session.get(PaperAccount, self.account).cash, D("1000"))
            self.assertEqual(session.scalars(select(PaperFill)).all(), [])

    def test_conflicting_or_out_of_order_event_is_rejected(self):
        event_id = uuid.uuid4()
        buy = Fill("BUY", 1, D("20"), D("0"))
        with Session(self.engine) as session, session.begin():
            self.fill(session, buy, event_id)
        with self.assertRaises(ValueError), Session(self.engine) as session, session.begin():
            self.fill(session, buy, event_id, filled_at=self.now + timedelta(seconds=1))
        with self.assertRaises(ValueError), Session(self.engine) as session, session.begin():
            self.fill(session, buy, filled_at=self.now - timedelta(seconds=1))
        with Session(self.engine) as session:
            self.assertEqual(session.get(PaperAccount, self.account).cash, D("980"))
            self.assertEqual(len(session.scalars(select(PaperFill)).all()), 1)


if __name__ == "__main__":
    unittest.main()
