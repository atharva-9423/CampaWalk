from typing import List, Literal, Optional
from pydantic import BaseModel, Field


class PanoramaHotspot(BaseModel):
    hotspot_id: Optional[str] = Field(None, max_length=64)
    target_pano_id: str = Field(..., min_length=4, max_length=64)
    label: Optional[str] = Field("", max_length=80)
    yaw: float = Field(..., ge=-360.0, le=360.0)
    pitch: float = Field(..., ge=-85.0, le=85.0)


class PanoramaPathSnapRequest(BaseModel):
    from_pano_id: str = Field(..., min_length=4, max_length=64)
    to_pano_id: str = Field(..., min_length=4, max_length=64)


class PanoramaPathSaveRequest(BaseModel):
    from_pano_id: str = Field(..., min_length=4, max_length=64)
    to_pano_id: str = Field(..., min_length=4, max_length=64)
    mode: Literal["manual", "straight"] = "manual"
    waypoints: List[List[float]] = Field(default_factory=list, max_length=60)


class PanoramaCreateRequest(BaseModel):
    image_id: str = Field(..., min_length=4, max_length=64)
    title: str = Field(..., min_length=2, max_length=120)
    description: Optional[str] = Field("", max_length=600)
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    heading_deg: float = Field(0.0, ge=0.0, le=360.0)
    initial_yaw: float = Field(0.0, ge=-360.0, le=360.0)
    initial_pitch: float = Field(0.0, ge=-85.0, le=85.0)
    connected_to: List[str] = Field(default_factory=list, max_length=20)
    hotspots: List[PanoramaHotspot] = Field(default_factory=list, max_length=30)
    chunk_count: int = Field(..., ge=1, le=60)
    content_type: str = Field("image/jpeg", max_length=40)
    size_bytes: int = Field(..., ge=1)
    width: int = Field(..., ge=1)
    height: int = Field(..., ge=1)


class PanoramaUpdateRequest(BaseModel):
    title: Optional[str] = Field(None, min_length=2, max_length=120)
    description: Optional[str] = Field(None, max_length=600)
    latitude: Optional[float] = Field(None, ge=-90.0, le=90.0)
    longitude: Optional[float] = Field(None, ge=-180.0, le=180.0)
    heading_deg: Optional[float] = Field(None, ge=0.0, le=360.0)
    initial_yaw: Optional[float] = Field(None, ge=-360.0, le=360.0)
    initial_pitch: Optional[float] = Field(None, ge=-85.0, le=85.0)
    connected_to: Optional[List[str]] = Field(None, max_length=20)
    hotspots: Optional[List[PanoramaHotspot]] = Field(None, max_length=30)
