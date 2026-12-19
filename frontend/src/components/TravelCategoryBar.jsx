import { Bike, Car, Footprints, Truck, Zap } from 'lucide-react';
import { TRAVEL_CATEGORIES } from '../utils/constants';

const ICONS = {
  pedestrian: Footprints,
  cyclist: Bike,
  two_wheeler: Zap,
  car: Car,
  heavy_vehicle: Truck,
};

export function TravelCategoryBar({ value, onChange, disabled = false, unsupported = {} }) {
  return (
    <div
      className="bg-bordeaux rounded-[1.5rem] border-[1.5px] border-bordeaux shadow-nb p-2 overflow-x-auto"
      role="radiogroup"
      aria-label="Road-user travel category"
    >
      <div className="grid grid-cols-5 gap-1.5 min-w-[300px]">
        {TRAVEL_CATEGORIES.map((cat) => {
          const Icon = ICONS[cat.id];
          const isActive = value === cat.id;
          const isUnsupported = unsupported?.[cat.id] === false;
          return (
            <button
              key={cat.id}
              type="button"
              role="radio"
              aria-checked={isActive}
              disabled={disabled}
              onClick={() => onChange(cat.id)}
              title={
                isUnsupported
                  ? `${cat.label} — no dedicated profile in current routing provider`
                  : cat.label
              }
              className={`relative flex flex-col items-center justify-center gap-1 rounded-[1.05rem] py-2.5 px-1.5 text-[11px] font-bold transition-all duration-150 focus-visible:outline-gold ${
                isActive
                  ? 'bg-gold text-bordeaux border-[1.5px] border-bordeaux shadow-[2px_2px_0px_#542126] -translate-y-0.5'
                  : 'text-vanilla/85 border border-transparent hover:text-vanilla hover:bg-cherry/60'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-cherry' : 'text-gold-light/85'}`} />
              <span className="truncate max-w-full leading-none">{cat.shortLabel}</span>
              {isUnsupported && (
                <span
                  className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-mutedred border border-vanilla"
                  aria-label="Profile unsupported by routing provider"
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
