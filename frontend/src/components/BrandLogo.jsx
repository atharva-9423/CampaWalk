import { APP_NAME, APP_TAGLINE_SANSKRIT } from '../utils/constants';

export function BrandLogo({ compact = false, showTagline = false }) {
  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      {/* Crisp flat matte-charcoal circular badge echoing the reference */}
      <div
        className={`flex items-center justify-center rounded-full bg-[#1A1A1A] text-white shrink-0 ${
          compact ? 'w-9 h-9' : 'w-10 h-10'
        }`}
        aria-hidden="true"
      >
        <svg viewBox="0 0 64 64" className={compact ? 'w-5 h-5' : 'w-5 h-5'} fill="none">
          <path
            d="M17 48L26 17H38L47 48"
            stroke="currentColor"
            strokeWidth="5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M32 22V28M32 34V40"
            stroke="#F7D15C"
            strokeWidth="4"
            strokeLinecap="round"
          />
        </svg>
      </div>
      <div className="min-w-0 leading-tight">
        <div
          className={`font-display font-bold tracking-tight text-[#1A1A1A] truncate ${
            compact ? 'text-[15px]' : 'text-base'
          }`}
        >
          {APP_NAME}
        </div>
        {showTagline && (
          <div className="text-[11px] font-medium text-charcoal-light truncate">
            {APP_TAGLINE_SANSKRIT}
          </div>
        )}
      </div>
    </div>
  );
}
