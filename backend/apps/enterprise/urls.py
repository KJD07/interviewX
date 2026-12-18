from django.urls import path

from .referral_views import (
    EnterpriseLeadCreateView,
    PartnerDashboardView,
    PartnerReferralCaptureView,
    PartnerRegisterView,
)
from .opening_views import (
    OrgApplicationDetailView,
    OrgInviteApplicantsView,
    OrgOpeningApplicationsView,
    OrgOpeningDetailView,
    OrgOpeningListView,
    OrgOpeningStatusView,
)
from .views import (
    OrgCandidateInviteBulkCreateView,
    OrgCandidateInviteDetailView,
    OrgInviteDecisionView,
    OrgShortlistExportView,
    OrgCandidateInviteListCreateView,
    OrgDashboardView,
    OrgInviteStartView,
    OrgQuestionTemplateView,
    OrgQuestionUploadView,
    OrgInviteTranscriptView,
    OrgRetryAssessmentView,
    OrgTopicInsightsView,
    ProctoringEventCreateView,
    TalentSearchView,
)

urlpatterns = [
    path("dashboard/", OrgDashboardView.as_view(), name="enterprise-dashboard"),
    path("topic-insights/", OrgTopicInsightsView.as_view(), name="enterprise-topic-insights"),
    path("question-bank/upload/", OrgQuestionUploadView.as_view(), name="enterprise-question-upload"),
    path("question-bank/template/", OrgQuestionTemplateView.as_view(), name="enterprise-question-template"),
    path("talent-search/", TalentSearchView.as_view(), name="enterprise-talent-search"),
    path("invites/", OrgCandidateInviteListCreateView.as_view(), name="enterprise-invite-list-create"),
    path("invites/bulk/", OrgCandidateInviteBulkCreateView.as_view(), name="enterprise-invite-bulk-create"),
    path("invites/from-applications/", OrgInviteApplicantsView.as_view(), name="enterprise-invite-applicants"),
    path("openings/", OrgOpeningListView.as_view(), name="enterprise-openings"),
    path("openings/<int:opening_id>/", OrgOpeningDetailView.as_view(), name="enterprise-opening"),
    path("openings/<int:opening_id>/status/", OrgOpeningStatusView.as_view(), name="enterprise-opening-status"),
    path("openings/<int:opening_id>/applications/", OrgOpeningApplicationsView.as_view(),
         name="enterprise-opening-applications"),
    path("openings/applications/<int:app_id>/", OrgApplicationDetailView.as_view(), name="enterprise-application"),
    path("invites/export/", OrgShortlistExportView.as_view(), name="enterprise-invite-export"),
    path("invites/<int:invite_id>/", OrgCandidateInviteDetailView.as_view(), name="enterprise-invite-detail"),
    path("invites/<int:invite_id>/decision/", OrgInviteDecisionView.as_view(), name="enterprise-invite-decision"),
    path("invites/<int:invite_id>/retry-assessment/", OrgRetryAssessmentView.as_view(), name="enterprise-retry-assessment"),
    path("invites/<int:invite_id>/transcript/", OrgInviteTranscriptView.as_view(), name="enterprise-invite-transcript"),
    path("invites/<str:token>/start/", OrgInviteStartView.as_view(), name="enterprise-invite-start"),
    path(
        "sessions/<int:session_id>/proctoring-events/",
        ProctoringEventCreateView.as_view(),
        name="enterprise-proctoring-event-create",
    ),
    path("referrals/capture/", PartnerReferralCaptureView.as_view(), name="enterprise-referral-capture"),
    path("leads/", EnterpriseLeadCreateView.as_view(), name="enterprise-lead-create"),
    path("partner/register/", PartnerRegisterView.as_view(), name="enterprise-partner-register"),
    path("partner/dashboard/", PartnerDashboardView.as_view(), name="enterprise-partner-dashboard"),
]
