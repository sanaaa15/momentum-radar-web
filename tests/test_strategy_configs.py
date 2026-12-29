import unittest
import uuid
from dataclasses import replace
from decimal import Decimal

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from backend.models import Base, StrategyConfig, User
from backend.strategy_configs import StrategyParameters, activate, create_draft


class StrategyConfigTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite:///:memory:")
        Base.metadata.create_all(self.engine)
        self.user, self.other = uuid.uuid4(), uuid.uuid4()
        with Session(self.engine) as session, session.begin():
            session.add_all([User(id=self.user, auth_identity="one"), User(id=self.other, auth_identity="two")])
        self.params = StrategyParameters(1, 5, 13, Decimal("1.5"), Decimal("1.0"), "fixed")

    def tearDown(self):
        self.engine.dispose()

    def test_draft_does_not_activate_and_explicit_activation_retires_previous(self):
        with Session(self.engine) as session, session.begin():
            first = create_draft(session, self.user, self.params)
            activate(session, self.user, first.id)
            second = create_draft(session, self.user, replace(self.params, ema_fast=6))
            self.assertEqual((first.status, second.status, second.version), ("active", "draft", 2))
            activate(session, self.user, second.id)
            self.assertEqual((first.status, second.status), ("retired", "active"))
            self.assertEqual(second.parameters["rvol_threshold"], "1.5")
        with Session(self.engine) as session:
            rows = session.scalars(select(StrategyConfig).where(StrategyConfig.user_id == self.user)).all()
            self.assertEqual(sum(row.status == "active" for row in rows), 1)

    def test_user_cannot_activate_someone_elses_configuration(self):
        with Session(self.engine) as session, session.begin():
            config = create_draft(session, self.user, self.params)
            with self.assertRaises(LookupError):
                activate(session, self.other, config.id)
            self.assertEqual(config.status, "draft")

    def test_trailing_draft_can_be_created_but_not_activated_for_live_paper(self):
        with Session(self.engine) as session, session.begin():
            config=create_draft(session,self.user,replace(self.params,exit_style="trailing"))
            with self.assertRaises(ValueError):
                activate(session,self.user,config.id)
            self.assertEqual(config.status,"draft")

    def test_invalid_combinations_are_rejected(self):
        for params in [replace(self.params, ema_fast=13), replace(self.params, timeframe_minutes=2),
                       replace(self.params, rvol_threshold=Decimal("NaN")),
                       replace(self.params, risk_percent=Decimal("0")),
                       replace(self.params, exit_style="unknown"), replace(self.params, ema_fast=True)]:
            with self.subTest(params=params), self.assertRaises(ValueError):
                params.as_json()


if __name__ == "__main__":
    unittest.main()
