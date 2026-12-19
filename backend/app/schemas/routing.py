from typing import List, Optional
from pydantic import BaseModel, Field

from app.core.constants import TravelCategory


class Coordinate(BaseModel):
    lat: float = Field(..., ge=-90.0, le=90.0)
    lng: float = Field(..., ge=-180.0, le=180.0)


class GeocodeRequest(BaseModel):
    query: str = Field(..., min_length=2, max_length=200)
    limit: int = Field(5, ge=1, le=10)


class RouteSearchRequest(BaseModel):
    origin: Coordinate
    destination: Coordinate
    origin_label: Optional[str] = Field(None, max_length=200)
    destination_label: Optional[str] = Field(None, max_length=200)
    travel_category: TravelCategory


class RouteGeometryPayload(BaseModel):
    route_id: str
    name: str
    distance_meters: float
    duration_seconds: float
    coordinates: List[List[float]] = Field(..., description="List of [lat, lng] points")


class RouteAssessRequest(BaseModel):
    origin: Coordinate
    destination: Coordinate
    origin_label: Optional[str] = Field(None, max_length=200)
    destination_label: Optional[str] = Field(None, max_length=200)
    travel_category: TravelCategory
    routes: List[RouteGeometryPayload] = Field(..., min_length=1, max_length=5)


class NotificationReadResponse(BaseModel):
    notification_id: str
    read_status: bool


class FcmTokenRequest(BaseModel):
    token: str = Field(..., min_length=10, max_length=500)
