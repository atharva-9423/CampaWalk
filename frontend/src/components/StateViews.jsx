import { AlertCircle, Inbox, Loader2, RefreshCw } from 'lucide-react';

export function LoadingState({ message = 'Loading...', compact = false }) {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center ${
        compact ? 'py-8' : 'py-14'
      } px-4`}
      role="status"
      aria-live="polite"
    >
      <div className="w-12 h-12 rounded-2xl bg-teal-soft border-[1.5px] border-bordeaux shadow-nb-sm flex items-center justify-center mb-3">
        <Loader2 className="w-6 h-6 text-teal animate-spin" />
      </div>
      <p className="text-sm font-bold text-charcoal">{message}</p>
    </div>
  );
}

export function EmptyState({ icon: Icon = Inbox, title, description, action }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-10 px-5 rounded-[1.5rem] bg-oat-light/70 border-[1.5px] border-dashed border-bordeaux/60">
      <div className="w-12 h-12 rounded-2xl bg-vanilla-light border-[1.5px] border-bordeaux shadow-nb-sm flex items-center justify-center mb-3 text-cherry">
        <Icon className="w-6 h-6" />
      </div>
      <h3 className="text-base font-extrabold text-bordeaux">{title}</h3>
      {description && (
        <p className="text-sm text-charcoal-light mt-1 max-w-md leading-relaxed">{description}</p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ title = 'Unable to load data', message, onRetry }) {
  return (
    <div
      className="flex flex-col items-center justify-center text-center py-9 px-5 rounded-[1.5rem] bg-mutedred-soft border-[1.5px] border-bordeaux shadow-nb"
      role="alert"
    >
      <div className="w-11 h-11 rounded-2xl bg-vanilla-light border-[1.5px] border-bordeaux shadow-nb-sm flex items-center justify-center mb-3 text-mutedred">
        <AlertCircle className="w-5 h-5" />
      </div>
      <h3 className="text-base font-extrabold text-bordeaux">{title}</h3>
      {message && (
        <p className="text-sm text-mutedred-deep mt-1 max-w-md leading-relaxed font-medium">{message}</p>
      )}
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="cw-pill-btn mt-4 bg-bordeaux text-vanilla hover:bg-cherry"
        >
          <RefreshCw className="w-4 h-4" />
          Try again
        </button>
      )}
    </div>
  );
}

export function ConfigBanner({ title, message }) {
  return (
    <div
      className="rounded-[1.25rem] bg-gold-soft border-[1.5px] border-bordeaux shadow-nb-sm px-4 py-3.5 text-sm text-bordeaux flex items-start gap-3"
      role="note"
    >
      <AlertCircle className="w-5 h-5 text-gold-deep shrink-0 mt-0.5" />
      <div className="min-w-0">
        <p className="font-extrabold text-bordeaux">{title}</p>
        <p className="text-charcoal mt-0.5 leading-relaxed">{message}</p>
      </div>
    </div>
  );
}
