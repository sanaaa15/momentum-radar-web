"""Resume the isolated historical study using the encrypted local broker connection."""
import argparse
import json
import subprocess
from pathlib import Path

from cryptography.fernet import Fernet
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from backend.broker import Broker
from backend.models import User


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--batch-size",type=int,default=800,choices=range(1,801))
    args=parser.parse_args()
    root=Path(__file__).resolve().parent.parent
    secret_file=root/".env.local"
    secrets=dict(line.split("=",1) for line in secret_file.read_text().splitlines() if "=" in line)
    engine=create_engine("sqlite:///"+(root/"local-radar.db").as_posix(),hide_parameters=True)
    with Session(engine) as db:
        owner=db.scalar(select(User).filter_by(auth_identity="radar"))
        connection=db.get(Broker,owner.id) if owner else None
        if not connection:raise SystemExit("Connect Upstox in the local dashboard first.")
        token=Fernet(secrets["TOKEN_ENCRYPTION_KEY"].encode()).decrypt(connection.ciphertext).decode()
    subprocess.run(["node",str(root/"backend"/"research_multisession.cjs")],
                   input=json.dumps({"token":token,"output":str(root/".research-data"/"multisession"),
                                     "batchLimit":args.batch_size}),text=True,check=True,cwd=root)


if __name__=="__main__":
    main()
