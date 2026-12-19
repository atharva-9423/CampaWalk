export const APP_NAME = 'CAMPA WALK';
export const APP_TAGLINE_SANSKRIT = 'सुरक्षित मार्गः। सुरक्षित जीवनम्।';
export const APP_SUBTITLE = 'A smarter approach to safer roads and informed commuting.';

export const TRAVEL_CATEGORIES = [
  { id: 'pedestrian', label: 'Pedestrian', shortLabel: 'Walk' },
  { id: 'cyclist', label: 'Cyclist', shortLabel: 'Cycle' },
  { id: 'two_wheeler', label: 'Two-wheeler', shortLabel: '2-Wheel' },
  { id: 'car', label: 'Car', shortLabel: 'Car' },
  { id: 'heavy_vehicle', label: 'Heavy vehicle', shortLabel: 'Heavy' },
];

export const HAZARD_CATEGORIES = [
  { id: 'potholes', label: 'Potholes' },
  { id: 'damaged_roads', label: 'Damaged roads' },
  { id: 'poor_street_lighting', label: 'Poor street lighting' },
  { id: 'unsafe_pedestrian_crossings', label: 'Unsafe pedestrian crossings' },
  { id: 'waterlogging', label: 'Waterlogging' },
  { id: 'road_obstructions', label: 'Road obstructions' },
  { id: 'dangerous_road_conditions', label: 'Dangerous road conditions' },
  { id: 'other_hazards', label: 'Other road-safety hazards' },
];

export const REPORT_STATUS_META = {
  SUBMITTED: {
    label: 'Submitted',
    bg: 'bg-oat-light',
    text: 'text-bordeaux',
    border: 'border-bordeaux/60',
    dot: 'bg-greige-dark',
    color: '#6D6057',
  },
  UNDER_REVIEW: {
    label: 'Under Review',
    bg: 'bg-gold-soft',
    text: 'text-gold-deep',
    border: 'border-gold-deep/60',
    dot: 'bg-gold-deep',
    color: '#9E7F47',
  },
  VERIFIED: {
    label: 'Verified Hazard',
    bg: 'bg-mutedred-soft',
    text: 'text-mutedred-deep',
    border: 'border-mutedred',
    dot: 'bg-mutedred',
    color: '#9E3F45',
  },
  ACTION_ASSIGNED: {
    label: 'Action Assigned',
    bg: 'bg-teal-soft',
    text: 'text-teal-deep',
    border: 'border-teal',
    dot: 'bg-teal',
    color: '#2F7775',
  },
  RESOLVED: {
    label: 'Resolved',
    bg: 'bg-sage-soft',
    text: 'text-sage-deep',
    border: 'border-sage',
    dot: 'bg-sage',
    color: '#718B78',
  },
  REJECTED: {
    label: 'Rejected',
    bg: 'bg-oat',
    text: 'text-charcoal-light',
    border: 'border-greige-dark',
    dot: 'bg-greige-dark',
    color: '#6D6057',
  },
};

export const WORKFLOW_STATUS_ORDER = [
  'SUBMITTED',
  'UNDER_REVIEW',
  'VERIFIED',
  'ACTION_ASSIGNED',
  'RESOLVED',
];

export const RISK_LEVEL_META = {
  ELEVATED_HIGH: {
    label: 'Elevated Hazard Exposure',
    badgeClass: 'bg-mutedred text-vanilla border border-bordeaux',
    barClass: 'bg-mutedred',
  },
  MODERATE: {
    label: 'Moderate Recorded Hazards',
    badgeClass: 'bg-gold text-bordeaux border border-bordeaux',
    barClass: 'bg-gold-deep',
  },
  LOWER_RELATIVE: {
    label: 'Lower Relative Exposure',
    badgeClass: 'bg-sage text-vanilla border border-bordeaux',
    barClass: 'bg-sage',
  },
  INSUFFICIENT_DATA: {
    label: 'Insufficient Data',
    badgeClass: 'bg-oat text-bordeaux border border-bordeaux',
    barClass: 'bg-greige-dark',
  },
};

export const DEFAULT_MAP_CENTER = (() => {
  const lat = parseFloat(import.meta.env.VITE_DEFAULT_MAP_LAT);
  const lng = parseFloat(import.meta.env.VITE_DEFAULT_MAP_LNG);
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    return [lat, lng];
  }
  return [22.5937, 78.9629];
})();

export const DEFAULT_MAP_ZOOM = (() => {
  const z = parseInt(import.meta.env.VITE_DEFAULT_MAP_ZOOM, 10);
  return Number.isFinite(z) && z >= 2 && z <= 18 ? z : 5;
})();
