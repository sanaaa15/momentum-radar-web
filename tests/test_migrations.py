import os
import io
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest.mock import patch

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import IntegrityError


class MigrationTests(unittest.TestCase):
    def test_postgres_migration_compiles_offline(self):
        output = io.StringIO()
        config = Config("alembic.ini", output_buffer=output)
        with patch.dict(os.environ, {"DATABASE_URL": "postgresql+psycopg://localhost/radar"}):
            command.upgrade(config, "head", sql=True)
        sql = output.getvalue()
        self.assertIn("CREATE TABLE users", sql)
        self.assertIn("CREATE UNIQUE INDEX uq_strategy_active_user", sql)
        self.assertIn("WHERE status = 'active'", sql)

    def test_upgrade_constraints_and_downgrade(self):
        with tempfile.TemporaryDirectory() as tmp:
            url = "sqlite:///" + str(Path(tmp, "test.sqlite")).replace("\\", "/")
            with patch.dict(os.environ, {"DATABASE_URL": url}):
                config = Config("alembic.ini")
                command.upgrade(config, "head")
                engine = create_engine(url)
                self.assertTrue({"users", "strategy_configs", "alerts", "alert_snapshots", "alert_actions",
                                 "notification_subscriptions", "notification_deliveries", "paper_accounts",
                                 "paper_trades", "paper_fills"}.issubset(inspect(engine).get_table_names()))
                user = uuid.uuid4().hex
                with engine.begin() as conn:
                    conn.execute(text("PRAGMA foreign_keys=ON"))
                    conn.execute(text("INSERT INTO users (id, auth_identity) VALUES (:id, 'user')"), {"id": user})
                    conn.execute(text("INSERT INTO strategy_configs (id, user_id, version, parameters, status) "
                                      "VALUES (:id, :user, 1, '{}', 'active')"),
                                 {"id": uuid.uuid4().hex, "user": user})
                for version, status in [(2, "active"), (1, "draft"), (0, "draft"), (3, "invalid")]:
                    with self.subTest(version=version, status=status):
                        with self.assertRaises(IntegrityError), engine.begin() as conn:
                            conn.execute(text("INSERT INTO strategy_configs (id, user_id, version, parameters, status) "
                                              "VALUES (:id, :user, :version, '{}', :status)"),
                                         {"id": uuid.uuid4().hex, "user": user, "version": version, "status": status})
                with self.assertRaises(IntegrityError), engine.begin() as conn:
                    conn.execute(text("INSERT INTO strategy_configs (id, user_id, version, parameters) "
                                      "VALUES (:id, :user, 4, '{}')"),
                                 {"id": uuid.uuid4().hex, "user": uuid.uuid4().hex})
                engine.dispose()
                command.downgrade(config, "base")
                engine = create_engine(url)
                self.assertNotIn("users", inspect(engine).get_table_names())
                engine.dispose()


if __name__ == "__main__":
    unittest.main()
