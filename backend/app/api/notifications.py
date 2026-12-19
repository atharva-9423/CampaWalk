from fastapi import APIRouter, Depends, HTTPException, status

from app.core.firebase import FirebaseUnavailableError
from app.core.security import AuthenticatedUser, get_current_user
from app.repositories.firebase_repo import FirebaseRepository
from app.schemas.routing import FcmTokenRequest, NotificationReadResponse

router = APIRouter(prefix="/notifications", tags=["Notifications"])
repo = FirebaseRepository()


@router.get("")
def list_my_notifications(user: AuthenticatedUser = Depends(get_current_user)):
    try:
        items = repo.list_notifications(user.uid)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    unread = sum(1 for n in items if not n.get("readStatus"))
    return {"notifications": items, "unread_count": unread}


@router.patch("/{notification_id}/read", response_model=NotificationReadResponse)
def mark_read(notification_id: str, user: AuthenticatedUser = Depends(get_current_user)):
    try:
        updated = repo.mark_notification_read(user.uid, notification_id)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    if not updated:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found.")
    return NotificationReadResponse(notification_id=notification_id, read_status=True)


@router.post("/read-all")
def mark_all_read(user: AuthenticatedUser = Depends(get_current_user)):
    try:
        updated_count = repo.mark_all_notifications_read(user.uid)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    return {"marked_read": updated_count}


@router.post("/fcm-token")
def register_fcm_token(
    payload: FcmTokenRequest,
    user: AuthenticatedUser = Depends(get_current_user),
):
    try:
        repo.save_fcm_token(user.uid, payload.token.strip())
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    return {"saved": True}
