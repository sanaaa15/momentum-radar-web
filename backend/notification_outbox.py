"""Stage notification deliveries alongside an alert in the same transaction."""

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.alerts import find_alert
from backend.models import NotificationDelivery, PushSubscription


def enqueue_alert(session: Session, user_id: uuid.UUID, alert_id: uuid.UUID,
                  event_id: uuid.UUID) -> list[NotificationDelivery]:
    """Enqueue one delivery per active subscription; callers own the transaction.

    A caller must use a stable event ID when retrying. A unique database
    constraint prevents the same event from being enqueued twice per device.
    This function neither sends notifications nor places broker orders.
    """
    if find_alert(session, user_id, alert_id) is None:
        raise LookupError("Alert not found")
    subscriptions = session.scalars(select(PushSubscription).where(
        PushSubscription.user_id == user_id, PushSubscription.status == "active"))
    deliveries = [NotificationDelivery(id=uuid.uuid4(), user_id=user_id,
                                       subscription_id=subscription.id, alert_id=alert_id,
                                       event_id=event_id) for subscription in subscriptions]
    session.add_all(deliveries)
    session.flush()
    return deliveries
