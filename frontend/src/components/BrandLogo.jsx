import { APP_NAME, APP_TAGLINE_SANSKRIT } from '../utils/constants';

export function BrandLogo({ compact = false, light = false, showTagline = false }) {
  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <div
        className={`flex items-center justify-center rounded-2xl border-[1.5px] shrink-0 ${
          compact ? 'w-9 h-9 shadow-[2px_2px_0px_#291218]' : 'w-11 h-11 shadow-[2px_2px_0px_#291218]'
        } ${
          light
            ? 'bg-gold text-bordeaux border-vanilla/80'
            : 'bg-cherry text-vanilla border-bordeaux'
        }`}
        aria-hidden="true"
      >
        <svg viewBox="0 0 64 64" className={compact ? 'w-6 h-6' : 'w-7 h-7'} fill="none">
          <path
            d="M16 49L25 18H39L48 49"
            stroke="currentColor"
            strokeWidth="5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M32 21V27M32 33V39M32 45V49"
            stroke={light ? '#542126' : '#D6C09A'}
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          <circle cx="32" cy="12" r="4" fill="#2F7775" stroke={light ? '#291218' : '#F4EDE3'} strokeWidth="1.5" />
        </svg>
      </div>
      <div className="min-w-0 leading-tight">
        <div
          className={`font-black tracking-tight truncate ${
            compact ? 'text-base' : 'text-lg'
          } ${light ? 'text-vanilla' : 'text-bordeaux'}`}
        >
          {APP_NAME}
        </div>
        {showTagline && (
          <div className={`text-[11px] font-semibold truncate ${light ? 'text-gold' : 'text-cherry'}`}>
            {APP_TAGLINE_SANSKRIT}
          </div>
        )}
      </div>
    </div>
  );
}
