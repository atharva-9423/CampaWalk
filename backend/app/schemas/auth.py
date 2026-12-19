from typing import Optional
from pydantic import BaseModel, ConfigDict, Field

from app.core.constants import TravelCategory, UserRole


class StudentRegisterRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=120)
    email: str = Field(..., min_length=5, max_length=254)
    enrollment_number: str = Field(..., min_length=2, max_length=60)
    institution_code: str = Field(..., min_length=2, max_length=40)
    password: str = Field(..., min_length=8, max_length=128)
    confirm_password: str = Field(..., min_length=8, max_length=128)
    preferred_travel_category: TravelCategory = TravelCategory.PEDESTRIAN


class UserProfileUpdateRequest(BaseModel):
    full_name: Optional[str] = Field(None, min_length=2, max_length=120)
    preferred_travel_category: Optional[TravelCategory] = None


class UserProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    uid: str
    profile_id: str
    email: str
    email_verified: bool
    role: UserRole
    institute_id: str
    institute_name: Optional[str] = None
    full_name: str
    enrollment_number: Optional[str] = None
    preferred_travel_category: Optional[TravelCategory] = None
    permissions: Optional[list[str]] = None


class InstitutePublicResponse(BaseModel):
    institute_id: str
    institute_name: str
    institution_code: str
    city: Optional[str] = None
    state: Optional[str] = None
