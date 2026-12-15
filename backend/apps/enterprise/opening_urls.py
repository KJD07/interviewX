"""Public job openings and applying: /api/openings/."""

from django.urls import path

from .opening_views import OpeningApplyView, PublicOpeningView

urlpatterns = [
    path("<int:opening_id>/", PublicOpeningView.as_view(), name="opening-public"),
    path("<int:opening_id>/apply/", OpeningApplyView.as_view(), name="opening-apply"),
]
