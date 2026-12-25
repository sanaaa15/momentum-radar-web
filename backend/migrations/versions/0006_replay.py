from alembic import op
import sqlalchemy as sa

revision="0006_replay"
down_revision="0005_broker"

def upgrade():
    op.create_table("replay_sessions",
        sa.Column("id",sa.Uuid,primary_key=True),
        sa.Column("user_id",sa.Uuid,nullable=False),
        sa.Column("strategy_id",sa.Uuid,nullable=False),
        sa.Column("payload",sa.JSON,nullable=False),
        sa.Column("state",sa.String(20),nullable=False),
        sa.Column("cursor",sa.BigInteger,nullable=False),
        sa.ForeignKeyConstraint(["strategy_id","user_id"],["strategy_configs.id","strategy_configs.user_id"]))

def downgrade():
    op.drop_table("replay_sessions")
