import os
import tempfile
import unittest
import uuid
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, delete, event, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.alerts import AlertInput, create_alert, find_alert, record_action
from backend.models import Alert, AlertAction, AlertSnapshot, NotificationDelivery, PushSubscription, StrategyConfig, User
from backend.notification_outbox import enqueue_alert


class AlertStoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        url = "sqlite:///" + str(Path(self.tmp.name, "test.sqlite")).replace("\\", "/")
        with patch.dict(os.environ, {"DATABASE_URL": url}):
            command.upgrade(Config("alembic.ini"), "head")
        self.engine = create_engine(url)
        @event.listens_for(self.engine, "connect")
        def enable_fk(connection, record):
            connection.execute("PRAGMA foreign_keys=ON")
        self.user, self.other, self.config = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
        with Session(self.engine) as session, session.begin():
            session.add_all([User(id=self.user, auth_identity="one"), User(id=self.other, auth_identity="two")])
            session.flush()
            session.add(StrategyConfig(id=self.config, user_id=self.user, version=1, parameters={}))
        now = datetime.now(timezone.utc)
        self.data = AlertInput(self.user, self.config, "NSE_FO|test", "bar-1", "CALL", now,
                               now + timedelta(minutes=1), Decimal("188"), Decimal("193"),
                               Decimal("191"), Decimal("174"), Decimal("224"), 75,
                               {"rvol": 2.4, "bid": 190})

    def tearDown(self):
        self.engine.dispose()
        self.tmp.cleanup()

    def test_snapshot_decision_and_user_isolation(self):
        with Session(self.engine) as session, session.begin():
            alert = create_alert(session, self.data)
            alert_id = alert.id
            self.data.market_conditions["bid"] = 1
            self.assertEqual(session.get(AlertSnapshot, alert_id).market_conditions["bid"], 190)
            self.assertIsNone(find_alert(session, self.other, alert_id))
            with self.assertRaises(LookupError):
                record_action(session, self.other, alert_id, "skip")
            record_action(session, self.user, alert_id, "took_trade")
        with Session(self.engine) as session:
            self.assertEqual(session.scalar(select(AlertAction)).action, "took_trade")
            self.assertEqual(session.get(AlertSnapshot, alert_id).market_conditions["bid"], 190)

    def test_duplicate_and_cross_user_strategy_are_rejected(self):
        with Session(self.engine) as session, session.begin():
            create_alert(session, self.data)
        with self.assertRaises(IntegrityError), Session(self.engine) as session, session.begin():
            create_alert(session, self.data)
        with self.assertRaises(IntegrityError), Session(self.engine) as session, session.begin():
            create_alert(session, replace(self.data, user_id=self.other, dedup_key="bar-2"))
        with Session(self.engine) as session:
            self.assertEqual(len(session.scalars(select(Alert)).all()), 1)
            self.assertEqual(len(session.scalars(select(AlertSnapshot)).all()), 1)

    def test_outer_transaction_rolls_back_alert_and_snapshot(self):
        with self.assertRaisesRegex(RuntimeError, "rollback"), Session(self.engine) as session, session.begin():
            create_alert(session, self.data)
            raise RuntimeError("rollback")
        with Session(self.engine) as session:
            self.assertEqual(session.scalars(select(Alert)).all(), [])
            self.assertEqual(session.scalars(select(AlertSnapshot)).all(), [])

    def test_database_rejects_snapshot_updates(self):
        with Session(self.engine) as session, session.begin():
            alert_id = create_alert(session, self.data).id
        with self.assertRaises(IntegrityError), Session(self.engine) as session, session.begin():
            session.execute(update(AlertSnapshot).where(AlertSnapshot.alert_id == alert_id)
                            .values(market_conditions={"bid": 0}))
        with self.assertRaises(IntegrityError), Session(self.engine) as session, session.begin():
            session.execute(delete(AlertSnapshot).where(AlertSnapshot.alert_id == alert_id))

    def test_outbox_is_scoped_deduplicated_and_transactional(self):
        with Session(self.engine) as session, session.begin():
            session.add_all([
                PushSubscription(id=uuid.uuid4(), user_id=self.user, endpoint="https://push.example/one", p256dh="key", auth="auth"),
                PushSubscription(id=uuid.uuid4(), user_id=self.other, endpoint="https://push.example/two", p256dh="key", auth="auth"),
                PushSubscription(id=uuid.uuid4(), user_id=self.user, endpoint="https://push.example/three", p256dh="key", auth="auth", status="inactive"),
            ])
            alert_id = create_alert(session, self.data).id
            event_id = uuid.uuid4()
            deliveries = enqueue_alert(session, self.user, alert_id, event_id)
            self.assertEqual(len(deliveries), 1)
            with self.assertRaises(LookupError):
                enqueue_alert(session, self.other, alert_id, uuid.uuid4())
        with self.assertRaises(IntegrityError), Session(self.engine) as session, session.begin():
            enqueue_alert(session, self.user, alert_id, event_id)
        with Session(self.engine) as session:
            self.assertEqual(len(session.scalars(select(NotificationDelivery)).all()), 1)

    def test_alert_and_outbox_rollback_together(self):
        with Session(self.engine) as session, session.begin():
            session.add(PushSubscription(id=uuid.uuid4(), user_id=self.user,
                                         endpoint="https://push.example/rollback", p256dh="key", auth="auth"))
        with self.assertRaisesRegex(RuntimeError, "rollback"), Session(self.engine) as session, session.begin():
            alert_id = create_alert(session, self.data).id
            enqueue_alert(session, self.user, alert_id, uuid.uuid4())
            raise RuntimeError("rollback")
        with Session(self.engine) as session:
            self.assertEqual(session.scalars(select(Alert)).all(), [])
            self.assertEqual(session.scalars(select(NotificationDelivery)).all(), [])


if __name__ == "__main__":
    unittest.main()
