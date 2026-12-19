from enum import Enum
from typing import Dict, List, Set


class UserRole(str, Enum):
    """Exactly two roles are allowed in CAMPA WALK."""

    STUDENT = "student"
    INSTITUTE_ADMIN = "institute_admin"


class TravelCategory(str, Enum):
    """Five supported road-user categories."""

    PEDESTRIAN = "pedestrian"
    CYCLIST = "cyclist"
    TWO_WHEELER = "two_wheeler"
    CAR = "car"
    HEAVY_VEHICLE = "heavy_vehicle"


class HazardCategory(str, Enum):
    """Exact eight hazard categories from the Master PRD."""

    POTHOLES = "potholes"
    DAMAGED_ROADS = "damaged_roads"
    POOR_LIGHTING = "poor_street_lighting"
    UNSAFE_CROSSING = "unsafe_pedestrian_crossings"
    WATERLOGGING = "waterlogging"
    ROAD_OBSTRUCTIONS = "road_obstructions"
    DANGEROUS_CONDITIONS = "dangerous_road_conditions"
    OTHER = "other_hazards"


class ReportStatus(str, Enum):
    """Strict issue lifecycle statuses."""

    SUBMITTED = "SUBMITTED"
    UNDER_REVIEW = "UNDER_REVIEW"
    VERIFIED = "VERIFIED"
    ACTION_ASSIGNED = "ACTION_ASSIGNED"
    RESOLVED = "RESOLVED"
    REJECTED = "REJECTED"


# Explicit state machine enforcing valid workflow transitions
ALLOWED_STATUS_TRANSITIONS: Dict[ReportStatus, Set[ReportStatus]] = {
    ReportStatus.SUBMITTED: {ReportStatus.UNDER_REVIEW, ReportStatus.VERIFIED, ReportStatus.REJECTED},
    ReportStatus.UNDER_REVIEW: {ReportStatus.VERIFIED, ReportStatus.REJECTED},
    ReportStatus.VERIFIED: {ReportStatus.ACTION_ASSIGNED, ReportStatus.RESOLVED, ReportStatus.REJECTED},
    ReportStatus.ACTION_ASSIGNED: {ReportStatus.RESOLVED, ReportStatus.VERIFIED},
    ReportStatus.RESOLVED: set(),
    ReportStatus.REJECTED: set(),
}

# Human-readable labels
HAZARD_CATEGORY_LABELS: Dict[HazardCategory, str] = {
    HazardCategory.POTHOLES: "Potholes",
    HazardCategory.DAMAGED_ROADS: "Damaged roads",
    HazardCategory.POOR_LIGHTING: "Poor street lighting",
    HazardCategory.UNSAFE_CROSSING: "Unsafe pedestrian crossings",
    HazardCategory.WATERLOGGING: "Waterlogging",
    HazardCategory.ROAD_OBSTRUCTIONS: "Road obstructions",
    HazardCategory.DANGEROUS_CONDITIONS: "Dangerous road conditions",
    HazardCategory.OTHER: "Other road-safety hazards",
}

TRAVEL_CATEGORY_LABELS: Dict[TravelCategory, str] = {
    TravelCategory.PEDESTRIAN: "Pedestrian",
    TravelCategory.CYCLIST: "Cyclist",
    TravelCategory.TWO_WHEELER: "Two-wheeler",
    TravelCategory.CAR: "Car",
    TravelCategory.HEAVY_VEHICLE: "Heavy vehicle",
}

# Base explainable severity weights (1-10 scale) for transparent rule-based assessment
HAZARD_BASE_SEVERITY: Dict[HazardCategory, float] = {
    HazardCategory.DANGEROUS_CONDITIONS: 8.5,
    HazardCategory.UNSAFE_CROSSING: 8.0,
    HazardCategory.ROAD_OBSTRUCTIONS: 7.5,
    HazardCategory.WATERLOGGING: 7.0,
    HazardCategory.POOR_LIGHTING: 6.5,
    HazardCategory.DAMAGED_ROADS: 6.5,
    HazardCategory.POTHOLES: 6.0,
    HazardCategory.OTHER: 5.0,
}

# Category vulnerability multipliers per road-user group (transparent domain rules)
ROAD_USER_MULTIPLIERS: Dict[TravelCategory, Dict[HazardCategory, float]] = {
    TravelCategory.PEDESTRIAN: {
        HazardCategory.UNSAFE_CROSSING: 1.5,
        HazardCategory.POOR_LIGHTING: 1.4,
        HazardCategory.WATERLOGGING: 1.25,
        HazardCategory.ROAD_OBSTRUCTIONS: 1.25,
        HazardCategory.DAMAGED_ROADS: 1.15,
        HazardCategory.POTHOLES: 1.0,
        HazardCategory.DANGEROUS_CONDITIONS: 1.3,
        HazardCategory.OTHER: 1.0,
    },
    TravelCategory.CYCLIST: {
        HazardCategory.POTHOLES: 1.45,
        HazardCategory.DAMAGED_ROADS: 1.4,
        HazardCategory.POOR_LIGHTING: 1.35,
        HazardCategory.ROAD_OBSTRUCTIONS: 1.35,
        HazardCategory.WATERLOGGING: 1.25,
        HazardCategory.UNSAFE_CROSSING: 1.2,
        HazardCategory.DANGEROUS_CONDITIONS: 1.35,
        HazardCategory.OTHER: 1.0,
    },
    TravelCategory.TWO_WHEELER: {
        HazardCategory.POTHOLES: 1.5,
        HazardCategory.WATERLOGGING: 1.45,
        HazardCategory.DAMAGED_ROADS: 1.35,
        HazardCategory.POOR_LIGHTING: 1.3,
        HazardCategory.ROAD_OBSTRUCTIONS: 1.3,
        HazardCategory.DANGEROUS_CONDITIONS: 1.4,
        HazardCategory.UNSAFE_CROSSING: 1.1,
        HazardCategory.OTHER: 1.0,
    },
    TravelCategory.CAR: {
        HazardCategory.WATERLOGGING: 1.35,
        HazardCategory.ROAD_OBSTRUCTIONS: 1.3,
        HazardCategory.DANGEROUS_CONDITIONS: 1.35,
        HazardCategory.POTHOLES: 1.05,
        HazardCategory.DAMAGED_ROADS: 1.15,
        HazardCategory.POOR_LIGHTING: 1.1,
        HazardCategory.UNSAFE_CROSSING: 1.05,
        HazardCategory.OTHER: 1.0,
    },
    TravelCategory.HEAVY_VEHICLE: {
        HazardCategory.ROAD_OBSTRUCTIONS: 1.45,
        HazardCategory.DAMAGED_ROADS: 1.35,
        HazardCategory.DANGEROUS_CONDITIONS: 1.45,
        HazardCategory.WATERLOGGING: 1.25,
        HazardCategory.POTHOLES: 0.9,
        HazardCategory.POOR_LIGHTING: 1.1,
        HazardCategory.UNSAFE_CROSSING: 1.15,
        HazardCategory.OTHER: 1.0,
    },
}

# Verified real routing profile mappings — NEVER silently substitute unsupported profiles.
ORS_PROFILES: Dict[TravelCategory, str] = {
    TravelCategory.PEDESTRIAN: "foot-walking",
    TravelCategory.CYCLIST: "cycling-regular",
    TravelCategory.CAR: "driving-car",
    TravelCategory.HEAVY_VEHICLE: "driving-hgv",
    # OpenRouteService standard API does NOT offer a dedicated two-wheeler/motorcycle profile.
}

OSRM_PROFILES: Dict[TravelCategory, str] = {
    TravelCategory.PEDESTRIAN: "foot",
    TravelCategory.CYCLIST: "bike",
    TravelCategory.CAR: "driving",
    # Standard public OSRM does NOT offer dedicated heavy-vehicle or two-wheeler profiles.
}

ALLOWED_IMAGE_MIME_TYPES: Set[str] = {"image/jpeg", "image/png", "image/webp"}
IMAGE_EXTENSION_MAP: Dict[str, str] = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
}

ACTIVE_HAZARD_STATUSES: List[ReportStatus] = [
    ReportStatus.SUBMITTED,
    ReportStatus.UNDER_REVIEW,
    ReportStatus.VERIFIED,
    ReportStatus.ACTION_ASSIGNED,
]

# Only institution-verified hazards appear on the public student map and trigger routing/detours
VERIFIED_MAP_STATUSES: List[ReportStatus] = [
    ReportStatus.VERIFIED,
    ReportStatus.ACTION_ASSIGNED,
]
