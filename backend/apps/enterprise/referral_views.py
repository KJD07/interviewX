from django.db.models import Sum
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from core.paging import paginate

from .models import CommissionLedger, EnterpriseLead, ReferralAttribution, ReferralPartner
from .referrals import (
    COMMISSION_PAYOUT_DAYS,
    get_active_partner,
    get_partner_for_user,
    normalize_partner_code,
    register_partner,
    sync_partner_commission_payouts,
)
from .serializers import EnterpriseLeadCreateSerializer, PartnerRegisterSerializer


def _partner_organizations(partner):
    return (ReferralAttribution.objects.filter(partner=partner)
            .select_related("organization").order_by("-attributed_at", "-pk"))


def _partner_leads(partner):
    """Leads that haven't become a customer yet."""
    return (EnterpriseLead.objects.filter(referral_partner=partner)
            .exclude(status=EnterpriseLead.Status.CONVERTED).order_by("-created_at", "-pk"))


def _partner_commissions(partner):
    return (CommissionLedger.objects.filter(partner=partner)
            .select_related("enterprise_payment__organization").order_by("-created_at", "-pk"))


def _organization_row(row):
    return {
        "organization_id": row.organization_id,
        "organization_name": row.organization.name,
        "attributed_at": row.attributed_at.isoformat(),
        "expires_at": row.expires_at.isoformat(),
        "source": row.source,
    }


def _lead_row(row):
    return {
        "id": row.id,
        "company_name": row.company_name,
        "contact_email": row.contact_email,
        "seats_needed": row.seats_needed,
        "status": row.status,
        "created_at": row.created_at.isoformat(),
    }


def _commission_row(row):
    return {
        "id": row.id,
        "organization_name": row.enterprise_payment.organization.name if row.enterprise_payment else None,
        "gross_amount_paise": row.gross_amount_paise,
        "commission_amount_paise": row.commission_amount_paise,
        "commission_rate": str(row.commission_rate),
        "status": row.status,
        "created_at": row.created_at.isoformat(),
        "paid_at": row.paid_at.isoformat() if row.paid_at else None,
    }


PARTNER_LISTS = {
    "organizations": (_partner_organizations, _organization_row),
    "leads": (_partner_leads, _lead_row),
    "commissions": (_partner_commissions, _commission_row),
}


def _partner_dashboard_payload(partner):
    sync_partner_commission_payouts(partner)

    commissions = CommissionLedger.objects.filter(partner=partner)
    earned_paise = commissions.aggregate(total=Sum("commission_amount_paise"))["total"] or 0
    pending_paise = (
        commissions.filter(status=CommissionLedger.Status.PENDING).aggregate(
            total=Sum("commission_amount_paise")
        )["total"]
        or 0
    )
    paid_paise = (
        commissions.filter(status=CommissionLedger.Status.PAID).aggregate(
            total=Sum("commission_amount_paise")
        )["total"]
        or 0
    )

    return {
        "partner": {
            "name": partner.name,
            "code": partner.code,
            "commission_rate": str(partner.commission_rate),
            "payout_days": COMMISSION_PAYOUT_DAYS,
        },
        "summary": {
            "referred_organizations": _partner_organizations(partner).count(),
            "open_leads": _partner_leads(partner).count(),
            "earned_paise": earned_paise,
            "pending_paise": pending_paise,
            "paid_paise": paid_paise,
        },
    }


class PartnerReferralCaptureView(APIView):
    """POST /api/enterprise/referrals/capture/ — validate and acknowledge a partner code."""

    permission_classes = [AllowAny]

    def post(self, request):
        code = normalize_partner_code(str(request.data.get("code", "")))
        partner = get_active_partner(code) if code else None
        if partner is None:
            return Response({"detail": "Invalid or inactive referral code."}, status=404)
        return Response(
            {
                "code": code,
                "discount_percent": int(partner.candidate_discount_percent or 0),
            },
            status=200,
        )


class EnterpriseLeadCreateView(APIView):
    """POST /api/enterprise/leads/ — public enterprise interest form.

    The lead records the partner referral code; staff convert it into an
    Organization (with attribution) from Django admin.
    """

    permission_classes = [AllowAny]

    def post(self, request):
        serializer = EnterpriseLeadCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        # Never auto-convert from this public form: conversion creates an
        # Organization, makes the (unverified) contact email's account its
        # admin, and books a partner commission. The lead keeps its partner
        # attribution; staff convert it from Django admin.
        lead = serializer.save(auto_convert_referred=False)
        converted = lead.status == lead.Status.CONVERTED and lead.organization_id is not None
        detail = (
            "Thanks — your enterprise workspace is being prepared and your partner has been credited."
            if converted and lead.referral_partner_id
            else "Thanks — we'll reach out shortly to set up your workspace."
        )
        return Response(
            {
                "id": lead.id,
                "detail": detail,
                "referral_partner": lead.referral_partner.name if lead.referral_partner_id else None,
                "converted": converted,
                "organization_id": lead.organization_id,
            },
            status=status.HTTP_201_CREATED,
        )


class PartnerRegisterView(APIView):
    """POST /api/enterprise/partner/register/ — self-serve partner enrollment."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = PartnerRegisterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        try:
            partner, created = register_partner(
                request.user,
                name=data.get("name") or "",
                contact_email=request.user.email,
                contact_phone=data["contact_phone"],
                preferred_code=data.get("preferred_code") or "",
                payout_notes=data.get("payout_notes") or "",
            )
        except ValueError as exc:
            status_code = (
                status.HTTP_409_CONFLICT
                if "already applied" in str(exc).lower()
                else status.HTTP_400_BAD_REQUEST
            )
            return Response({"detail": str(exc)}, status=status_code)

        pending = partner.status == ReferralPartner.Status.PENDING
        payload = {
            "created": created,
            "status": partner.status,
            "detail": (
                "Thanks — your partner access request is with our team. We'll email you once it's approved."
                if pending
                else (
                    "You're enrolled in the partner program."
                    if created
                    else "You're already enrolled — here's your partner dashboard."
                )
            ),
        }
        if not pending:
            payload["partner"] = {
                "name": partner.name,
                "code": partner.code,
                "commission_rate": str(partner.commission_rate),
                "payout_days": COMMISSION_PAYOUT_DAYS,
            }
        return Response(
            payload,
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


def _active_partner_or_error(user):
    partner = get_partner_for_user(user)
    if partner is None:
        return None, Response({"detail": "Not a referral partner."}, status=404)
    if partner.status == ReferralPartner.Status.PENDING:
        return None, Response(
            {
                "detail": "Your partner access request is pending admin approval.",
                "status": partner.status,
            },
            status=status.HTTP_403_FORBIDDEN,
        )
    if partner.status != ReferralPartner.Status.ACTIVE:
        return None, Response({"detail": "Partner account is not active."}, status=404)
    return partner, None


class PartnerDashboardView(APIView):
    """GET /api/enterprise/partner/dashboard/ — partner commission summary.
    The lists behind the totals are paged by PartnerListView."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        partner, error = _active_partner_or_error(request.user)
        return error or Response(_partner_dashboard_payload(partner))


class PartnerListView(APIView):
    """GET /api/enterprise/partner/lists/<organizations|leads|commissions>/?page="""

    permission_classes = [IsAuthenticated]

    def get(self, request, kind):
        partner, error = _active_partner_or_error(request.user)
        if error:
            return error
        if kind not in PARTNER_LISTS:
            return Response({"detail": "Not found."}, status=404)
        rows, serialize = PARTNER_LISTS[kind]
        return Response(paginate(request.query_params, rows(partner), serialize))
