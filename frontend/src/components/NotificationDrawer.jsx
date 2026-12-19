import { useEffect } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { SheetModal } from './SheetModal';
import { EmptyState, ErrorState, LoadingState } from './StateViews';
import { formatDateTime } from '../utils/formatters';

export function NotificationDrawer({
  open,
  onClose,
  notifications,
  loading,
  error,
  onRetry,
  onMarkRead,
  onMarkAllRead,
}) {
  useEffect(() => {
    if (open && onRetry && !notifications.length && !loading && !error) {
      onRetry();
    }
  }, [open, notifications.length, loading, error, onRetry]);

  const unreadCount = notifications.filter((n) => !n.readStatus).length;

  return (
    <SheetModal
      open={open}
      onClose={onClose}
      title="Notifications"
      subtitle={unreadCount > 0 ? `${unreadCount} unread update(s)` : 'Live updates on your hazard reports'}
      pillLabel="CAMPA WALK"
      tone="neutral"
      headerAction={
        unreadCount > 0 ? (
          <button
            type="button"
            onClick={onMarkAllRead}
            className="cw-icon-btn w-9 h-9"
            title="Mark all as read"
            aria-label="Mark all notifications as read"
          >
            <CheckCheck className="w-4 h-4" />
          </button>
        ) : null
      }
    >
      {loading && <LoadingState message="Loading notifications..." compact />}
      {!loading && error && <ErrorState message={error} onRetry={onRetry} />}
      {!loading && !error && notifications.length === 0 && (
        <EmptyState
          icon={Bell}
          title="No notifications yet"
          description="You will receive updates here when an authorized administrator reviews or updates your hazard reports."
        />
      )}
      {!loading &&
        !error &&
        notifications.map((n) => (
          <button
            key={n.notificationId}
            type="button"
            onClick={() => !n.readStatus && onMarkRead(n.notificationId)}
            className={`w-full text-left rounded-[1.25rem] p-4 transition-all border-[1.5px] border-bordeaux shadow-nb-sm ${
              n.readStatus
                ? 'bg-vanilla-light text-charcoal'
                : 'bg-teal-soft text-bordeaux'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <p className="font-extrabold text-sm">{n.title}</p>
              {!n.readStatus && (
                <span className="w-2.5 h-2.5 rounded-full bg-mutedred border border-bordeaux shrink-0 mt-1" aria-label="Unread" />
              )}
            </div>
            <p className="text-sm mt-1 text-charcoal-light leading-relaxed">{n.message}</p>
            <p className="text-[11px] font-bold text-greige-dark mt-2">
              {formatDateTime(n.createdAt)}
            </p>
          </button>
        ))}
    </SheetModal>
  );
}
