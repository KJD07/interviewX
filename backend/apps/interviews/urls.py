from django.urls import path

from .views import (
    BeginInterviewView,
    ChatView,
    EndInterviewView,
    InterviewSessionDetailView,
    InterviewSessionListCreateView,
    InterviewSummaryView,
    InterviewStatusView,
    ProgressView,
    RealInterviewReportListCreateView,
    StartInterviewView,
)

urlpatterns = [
    # existing CRUD
    path("", InterviewSessionListCreateView.as_view(), name="interview-list-create"),
    # Progress dashboard (must be registered before the <int:session_id>/
    # pattern is reachable via any client-side route, though the int
    # converter already prevents "progress" from matching it).
    path("progress/", ProgressView.as_view(), name="interview-progress"),
    path("<int:session_id>/", InterviewSessionDetailView.as_view(), name="interview-detail"),
    path("<int:session_id>/status/", InterviewStatusView.as_view(), name="interview-status"),
    # Interview lifecycle
    path("start/", StartInterviewView.as_view(), name="interview-start"),
    path("<int:session_id>/begin/", BeginInterviewView.as_view(), name="interview-begin"),
    path("<int:session_id>/chat/", ChatView.as_view(), name="interview-chat"),
    path("<int:session_id>/end/", EndInterviewView.as_view(), name="interview-end"),
    # Real-interview-report form (paid plans submit; own reports listable by anyone)
    path("summary/", InterviewSummaryView.as_view(), name="interview-summary"),
    path("real-reports/", RealInterviewReportListCreateView.as_view(), name="interview-real-reports"),
]