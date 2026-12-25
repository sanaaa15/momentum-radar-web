import os,json,time
from datetime import datetime,timezone,timedelta
from urllib.parse import urlsplit
from sqlalchemy import create_engine,select
from sqlalchemy.orm import Session
from fastapi import HTTPException,Depends
from pywebpush import webpush,WebPushException
from backend.models import PushSubscription as Sub,NotificationDelivery as Delivery,Alert,AlertSnapshot


def valid(endpoint):
    url=urlsplit(endpoint)
    return url.scheme=="https" and url.netloc in {"fcm.googleapis.com","updates.push.services.mozilla.com","web.push.apple.com"}


def install(app,account):
    @app.get("/api/v1/push/key")
    def key(owner=Depends(account)):
        if not os.getenv("VAPID_PUBLIC_KEY"):
            raise HTTPException(503)
        return {"key":os.environ["VAPID_PUBLIC_KEY"]}

    @app.post("/api/v1/push/subscriptions")
    def subscribe(body:dict,owner=Depends(account)):
        db,uid=owner
        endpoint=body.get("endpoint")
        if not isinstance(endpoint,str) or not valid(endpoint):
            raise HTTPException(422)
        sub=db.scalar(select(Sub).filter_by(endpoint=endpoint))
        if sub and sub.user_id!=uid:
            raise HTTPException(409)
        if not sub:
            sub=Sub(user_id=uid,endpoint=endpoint)
            db.add(sub)
        keys=body.get("keys",{})
        if not all(keys.get(k) for k in ("auth","p256dh")):
            raise HTTPException(422)
        sub.auth,sub.p256dh=keys["auth"],keys["p256dh"]
        sub.status="inactive" if body.get("inactive") else "active"
        return {"active":sub.status=="active"}


def deliver(db):
    now=datetime.now(timezone.utc)
    row=db.scalar(select(Delivery).filter_by(status="pending").where(
        (Delivery.next_retry_at==None)|(Delivery.next_retry_at<=now)).order_by(Delivery.created_at).limit(1).with_for_update(skip_locked=True))
    if not row:
        return False
    sub=db.get(Sub,row.subscription_id)
    a=db.get(Alert,row.alert_id)
    snapshot=db.get(AlertSnapshot,a.id).market_conditions
    ttl=int((a.expires_at.astimezone(timezone.utc)-now).total_seconds())
    if ttl<=0 or sub.status!="active" or a.status!="active" or not valid(sub.endpoint):
        row.status="expired"
        return True
    payload=dict(eventId=str(row.event_id),alertId=str(a.id),expiresAt=a.expires_at.astimezone(timezone.utc).isoformat(),
        title=f'{a.direction} {snapshot.get("contract",a.instrument_key)}',
        body=f'Entry {a.entry_low:g}–{a.entry_high:g} · Stop {a.stop:g} · Target {a.target:g} · LTP {snapshot.get("ltp","—")} · 4/4')
    row.attempts+=1
    try:
        webpush(subscription_info=dict(endpoint=sub.endpoint,keys=dict(auth=sub.auth,p256dh=sub.p256dh)),
            data=json.dumps(payload),vapid_private_key=os.environ["VAPID_PRIVATE_KEY"],
            vapid_claims={"sub":os.environ["VAPID_SUBJECT"]},ttl=ttl,timeout=5)
        row.status="sent"
        row.sent_at=now
    except Exception as exc:
        status=getattr(getattr(exc,"response",None),"status_code",None)
        if status in (404,410):
            sub.status="inactive"
        if row.attempts>=4 or status in (400,401,403,404,410):
            row.status="failed"
        else:
            row.next_retry_at=now+timedelta(seconds=2**row.attempts)
    return True


if __name__=="__main__":
    engine=create_engine(os.environ["DATABASE_URL"],hide_parameters=True,pool_pre_ping=True)
    while True:
        with Session(engine) as db,db.begin():
            busy=deliver(db)
        if not busy:
            time.sleep(1)
