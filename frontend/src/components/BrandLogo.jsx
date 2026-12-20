import campaLogoCircle from '../assets/campa-logo-circle.png';
import { APP_NAME, APP_TAGLINE_SANSKRIT } from '../utils/constants';

export function BrandLogo({ compact = false, showTagline = false }) {
  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      {/* Circular CAMPA WALK brand logo */}
      <div
        className={`rounded-full overflow-hidden shrink-0 border border-[#D7D4C5] bg-[#280D12] ${
          compact ? 'w-9 h-9' : 'w-10 h-10'
        }`}
      >
        <img
          src={campaLogoCircle}
          alt={`${APP_NAME} logo`}
          className="w-full h-full object-cover object-center block"
        />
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
