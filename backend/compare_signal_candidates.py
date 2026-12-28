"""Candidate-count study on symbols already alerted today, with no order-book claims."""
import gzip
import json
import subprocess
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import quote
from zoneinfo import ZoneInfo

import httpx
from cryptography.fernet import Fernet
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from backend.broker import Broker
from backend.models import Alert, AlertSnapshot, User


def main():
    root=Path(__file__).resolve().parent.parent
    secrets=dict(line.split("=",1) for line in (root/".env.local").read_text().splitlines() if "=" in line)
    now=datetime.now(ZoneInfo("Asia/Kolkata"))
    day=now.date()
    cutoff=int(now.timestamp()*1000)
    selected={}
    with Session(create_engine("sqlite:///"+(root/"local-radar.db").as_posix())) as db:
        owner=db.scalar(select(User).filter_by(auth_identity="radar"))
        token=Fernet(secrets["TOKEN_ENCRYPTION_KEY"].encode()).decrypt(db.get(Broker,owner.id).ciphertext).decode()
        for a in db.scalars(select(Alert).filter_by(user_id=owner.id)):
            triggered=a.triggered_at.replace(tzinfo=ZoneInfo("UTC")) if a.triggered_at.tzinfo is None else a.triggered_at
            if triggered.astimezone(ZoneInfo("Asia/Kolkata")).date()!=day: continue
            snapshot=db.get(AlertSnapshot,a.id).market_conditions
            parts=a.dedup_key.split(":")
            if len(parts)>=4:
                selected[parts[1]]={"key":parts[1],"symbol":snapshot.get("contract","").split(" ")[0],"option":a.instrument_key}
    if not selected:
        print("No observed alert instruments are available for the study.")
        return
    with httpx.Client(trust_env=False,timeout=35,headers={"User-Agent":"MomentumRadar/1.0"}) as public:
        response=public.get("https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz")
        response.raise_for_status()
        raw=response.content
        master=json.loads(gzip.decompress(raw) if raw[:2]==b"\x1f\x8b" else raw)
    wanted=set(selected)|{v["option"] for v in selected.values()}
    instruments={row.get("instrument_key"):row for row in master if row.get("instrument_key") in wanted}
    del master
    with httpx.Client(trust_env=False,timeout=25,headers={"Authorization":"Bearer "+token,
            "Accept":"application/json","User-Agent":"MomentumRadar/1.0"}) as client:
        def get(path):
            r=client.get("https://api.upstox.com/"+path)
            if r.status_code!=200:return None
            return r.json().get("data")
        calendar=get("v2/market/timings/"+str(day)) or []
        nfo=[row for row in calendar if row.get("exchange")=="NFO"]
        if len(nfo)!=1:
            print("Exchange session data unavailable.")
            return
        session={"start":nfo[0]["start_time"],"end":nfo[0]["end_time"]}
        items=[]
        for key,item in selected.items():
            future=instruments.get(key,{})
            option=instruments.get(item["option"],{})
            expiry=option.get("expiry")
            if not expiry or not future.get("tick_size"):
                items.append({"key":key,"symbol":item["symbol"]})
                continue
            item["tick"]=future["tick_size"]/100
            item["expiry"]=datetime.fromtimestamp(expiry/1000,ZoneInfo("Asia/Kolkata")).date().isoformat()
            encoded=quote(key,safe="")
            end=(day-timedelta(days=1)).isoformat()
            start=(day-timedelta(days=22)).isoformat()
            prior=get("v3/historical-candle/"+encoded+"/minutes/1/"+end+"/"+start)
            current=get("v3/historical-candle/intraday/"+encoded+"/minutes/1")
            item["prior"]=(prior or {}).get("candles",[])
            item["current"]=(current or {}).get("candles",[])
            items.append(item)
    payload={"day":str(day),"session":session,"cutoff":cutoff,"items":items}
    proc=subprocess.run(["node","backend/compare_signal_candidates.cjs"],input=json.dumps(payload),
                        text=True,capture_output=True,timeout=60,check=True)
    result=json.loads(proc.stdout)
    print("Completed-bar candidate study as of",now.isoformat(timespec="seconds"))
    print("Instruments selected from today's alerts:",result["instruments"],"unavailable:",result["unavailable"])
    for name,count in result["totals"].items():print(name,"directional candidates:",count)
    print("Faster draft: EMA 3/8, RVOL 1.3, with VWAP and breakout; current: EMA 5/13, RVOL 1.8.")
    print("Earlier extension means its default core direction rules; quote, option selection, spread and liquidity gates excluded.")
    print("Survivorship-selected sample; these are hypothetical candidates, not profits or live alerts.")


if __name__=="__main__":
    main()
