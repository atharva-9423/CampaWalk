import pallottiCampusBg from '../assets/pallotti-campus-bg.webp';

/**
 * Full-bleed St. Vincent Pallotti campus background.
 * Uses `object-cover object-center` so narrow mobile screens crop cleanly from
 * the left and right sides with zero stretching or shrinking, keeping PALLOTTI centered.
 */
export function CampusBackground({ withSidebarOffset = false, tintClass = 'bg-[#F2F1E8]/25' }) {
  return (
    <div
      className={`fixed inset-0 z-0 pointer-events-none overflow-hidden ${
        withSidebarOffset ? 'lg:left-64' : ''
      }`}
      aria-hidden="true"
    >
      <img
        src={pallottiCampusBg}
        alt=""
        className="w-full h-full object-cover object-center select-none"
      />
      <div className={`absolute inset-0 ${tintClass}`} />
    </div>
  );
}
