from typing import Optional
from pydantic import BaseModel, Field

from app.core.constants import HazardCategory, ReportStatus


class ReportCreateRequest(BaseModel):
    category: HazardCategory
    description: str = Field(..., min_length=10, max_length=1500)
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    location_label: Optional[str] = Field(None, max_length=240)
    image_url: Optional[str] = Field(None, max_length=1000)


class ReportStatusUpdateRequest(BaseModel):
    status: ReportStatus
    admin_notes: Optional[str] = Field(None, max_length=1000)
    rejection_reason: Optional[str] = Field(None, max_length=500)
    duplicate_of_report_id: Optional[str] = Field(None, max_length=80)
    resolution_description: Optional[str] = Field(None, max_length=1000)


class IssueAssignRequest(BaseModel):
    assigned_to: str = Field(..., min_length=2, max_length=150)
    department: Optional[str] = Field(None, max_length=120)
    action_notes: Optional[str] = Field(None, max_length=1000)


class CoverageConfigUpdateRequest(BaseModel):
    min_lat: float = Field(..., ge=-90.0, le=90.0)
    max_lat: float = Field(..., ge=-90.0, le=90.0)
    min_lng: float = Field(..., ge=-180.0, le=180.0)
    max_lng: float = Field(..., ge=-180.0, le=180.0)
    label: Optional[str] = Field(None, max_length=120)
