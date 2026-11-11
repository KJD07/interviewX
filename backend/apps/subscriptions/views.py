import hashlib
import hmac
import logging
from datetime import datetime, timezone, timedelta
from decimal import Decimal, InvalidOperation
from urllib.parse import urlencode

from django.conf import settings
from django.db import transaction
from django.db.models import F
from django.http import HttpResponseRedirect
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_exempt
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from core.posthog_client import capture_event
from core.payu import (
    generate_txnid,
    paise_to_amount_str,
    payment_request_hash,
    payment_response_hash,
    verify_payment_status,
)

from apps.enterprise.referrals import (
    get_active_partner,
    normalize_partner_code,
    partner_discount_amount_paise,
)

from .models import PaymentOrder
from .plans import (
    TOPUP_PACKS,
    amount_for,
    billing_days,
    billing_periods_for,
    plan_label,
    purchasable_plans,
    topup_amount_for,
    topup_credits_for,
    topups_purchasable,
)

logger = logging.getLogger(__name__)


_STUCK_ORDER_AGE = timedelta(minutes=5)


def _callback_url(name: str) -> str:
    base = settings.BACKEND_URL.rstrip("/")
    return f"{base}/api/subscriptions/payu/{name}/"


def _frontend_redirect(path: str, **query) -> HttpResponseRedirect:
    url = settings.FRONTEND_URL.rstrip("/") + path
    if query:
        url += "?" + urlencode(query)
    return HttpResponseRedirect(url)


def _settle_order(order_id, payment_id, payment_hash=""):
    capture_props = None
    user_id = None
    with transaction.atomic():
        order = (
            PaymentOrder.objects.select_for_update()
            .select_related("user")
            .get(pk=order_id)
        )
        if order.status != PaymentOrder.Status.CREATED:
            return

        now = datetime.now(timezone.utc)
        order.payu_payment_id = payment_id
        order.payu_hash = payment_hash
        order.status = PaymentOrder.Status.PAID
        order.paid_at = now
        order.save(update_fields=["payu_payment_id", "payu_hash", "status", "paid_at"])

        user = order.user
        user_id = user.id
        if order.topup_pack:
            type(user).objects.filter(pk=user.pk).update(
                bonus_interviews=F("bonus_interviews") + order.topup_credits
            )
        else:
            # Buying the plan you already have extends it instead of throwing
            # away the days left (e.g. switching from monthly to yearly).
            start = now
            if (user.subscription_plan == order.plan and user.subscription_end_date
                    and user.subscription_end_date > now):
                start = user.subscription_end_date
            type(user).objects.filter(pk=user.pk).update(
                subscription_plan=order.plan,
                subscription_end_date=start + timedelta(days=billing_days(order.billing)),
                interviews_this_month=0,
                current_cycle_start=now,
            )

        capture_props = {
            "amount_paise": order.amount,
            "plan": order.plan or order.topup_pack or "topup",
            "topup_pack": order.topup_pack or "",
            "product_area": "practice",
        }

    if user_id and capture_props:
        capture_event(user_id, "subscription_purchased", capture_props)


def _reconcile_stuck_orders(user):
    cutoff = datetime.now(timezone.utc) - _STUCK_ORDER_AGE
    stuck = PaymentOrder.objects.filter(
        user=user, status=PaymentOrder.Status.CREATED, created_at__lte=cutoff
    )
    if not stuck.exists():
        return

    for order in stuck:
        details = verify_payment_status(order.payu_txnid)
        if not details:
            continue
        if details.get("status") == "success":
            _settle_order(order.pk, details.get("mihpayid", ""))


def _resolve_partner_pricing(list_amount_paise: int, partner_code: str):
    code = normalize_partner_code(partner_code or "")
    if not code:
        return list_amount_paise, 0, ""
    partner = get_active_partner(code)
    if partner is None:
        raise ValueError("Invalid or inactive coupon code.")
    charged = partner_discount_amount_paise(list_amount_paise, partner)
    return charged, int(partner.candidate_discount_percent or 0), code


def _build_payu_payload(user, amount_paise: int, productinfo: str) -> dict:
    txnid = generate_txnid()
    amount = paise_to_amount_str(amount_paise)
    firstname = (user.first_name or user.username or "User")[:60]
    email = user.email
    phone = ""

    key = settings.PAYU_MERCHANT_KEY
    salt = settings.PAYU_MERCHANT_SALT
    hash_value = payment_request_hash(
        key=key,
        txnid=txnid,
        amount=amount,
        productinfo=productinfo,
        firstname=firstname,
        email=email,
        salt=salt,
    )

    return {
        "txnid": txnid,
        "amount": amount,
        "productinfo": productinfo,
        "firstname": firstname,
        "email": email,
        "phone": phone,
        "surl": _callback_url("success"),
        "furl": _callback_url("failure"),
        "key": key,
        "hash": hash_value,
        "action": settings.PAYU_PAYMENT_URL,
        "currency": "INR",
    }


class CreateOrderView(APIView):
    """
    POST /api/subscriptions/create-order/
    Body: {"plan": "pro" | "premium" | "max", "billing"?: "monthly" | "yearly"}
    Creates a PayU transaction and returns hosted-checkout form fields.
    """

    permission_classes = [IsAuthenticated]

    def post(self, request):
        plan = request.data.get("plan", "")
        allowed = purchasable_plans()
        if plan not in allowed:
            return Response(
                {"detail": f"Invalid plan. Choose one of: {', '.join(sorted(allowed))}."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        billing = request.data.get("billing") or "monthly"
        if billing not in billing_periods_for(plan):
            return Response(
                {"detail": f"Invalid billing period. Choose one of: {', '.join(sorted(billing_periods_for(plan)))}."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if not settings.PAYU_MERCHANT_KEY or not settings.PAYU_MERCHANT_SALT:
            return Response(
                {"detail": "Payment gateway is not configured."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        _reconcile_stuck_orders(request.user)

        list_amount_paise = amount_for(plan, billing)
        try:
            amount_paise, discount_percent, applied_code = _resolve_partner_pricing(
                list_amount_paise,
                request.data.get("partner_code") or request.data.get("coupon_code") or "",
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        payload = _build_payu_payload(
            request.user,
            amount_paise,
            f"EvaluLabs {plan_label(plan)} Plan — {'1 Year' if billing == 'yearly' else '1 Month'}",
        )

        PaymentOrder.objects.create(
            user=request.user,
            payu_txnid=payload["txnid"],
            amount=amount_paise,
            list_amount_paise=list_amount_paise if discount_percent else 0,
            partner_code=applied_code,
            discount_percent=discount_percent,
            plan=plan,
            billing=billing,
        )

        return Response(
            {
                **payload,
                "plan": plan,
                "billing": billing,
                "list_amount_paise": list_amount_paise,
                "discount_percent": discount_percent,
                "partner_code": applied_code,
            },
            status=status.HTTP_201_CREATED,
        )


class CreateTopupOrderView(APIView):
    """
    POST /api/subscriptions/topup/create-order/
    Body: {"pack": "spark" | "boost" | "power"}
    """

    permission_classes = [IsAuthenticated]

    def post(self, request):
        if not topups_purchasable():
            return Response(
                {"detail": "Top-up packs aren't sold while interviews are free for everyone."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        pack = request.data.get("pack", "")
        if pack not in TOPUP_PACKS:
            return Response(
                {"detail": f"Invalid pack. Choose one of: {', '.join(TOPUP_PACKS)}."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if not settings.PAYU_MERCHANT_KEY or not settings.PAYU_MERCHANT_SALT:
            return Response(
                {"detail": "Payment gateway is not configured."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        _reconcile_stuck_orders(request.user)

        list_amount_paise = topup_amount_for(pack)
        try:
            amount_paise, discount_percent, applied_code = _resolve_partner_pricing(
                list_amount_paise,
                request.data.get("partner_code") or request.data.get("coupon_code") or "",
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        credits = topup_credits_for(pack)
        pack_label = TOPUP_PACKS[pack]["label"]
        payload = _build_payu_payload(
            request.user,
            amount_paise,
            f"EvaluLabs {pack_label} — {credits} interviews",
        )

        PaymentOrder.objects.create(
            user=request.user,
            payu_txnid=payload["txnid"],
            amount=amount_paise,
            list_amount_paise=list_amount_paise if discount_percent else 0,
            partner_code=applied_code,
            discount_percent=discount_percent,
            plan="",
            topup_pack=pack,
            topup_credits=credits,
        )

        return Response(
            {
                **payload,
                "pack": pack,
                "credits": credits,
                "list_amount_paise": list_amount_paise,
                "discount_percent": discount_percent,
                "partner_code": applied_code,
            },
            status=status.HTTP_201_CREATED,
        )


def _verify_and_settle_callback(post_data: dict) -> PaymentOrder | None:
    txnid = post_data.get("txnid", "")
    received_hash = post_data.get("hash", "")
    payu_status = post_data.get("status", "")

    if not txnid or not received_hash:
        return None

    try:
        order = PaymentOrder.objects.get(payu_txnid=txnid)
    except PaymentOrder.DoesNotExist:
        return None

    if order.status == PaymentOrder.Status.PAID:
        return order

    expected_hash = payment_response_hash(
        salt=settings.PAYU_MERCHANT_SALT,
        status=payu_status,
        key=post_data.get("key", settings.PAYU_MERCHANT_KEY),
        txnid=txnid,
        amount=post_data.get("amount", paise_to_amount_str(order.amount)),
        productinfo=post_data.get("productinfo", ""),
        firstname=post_data.get("firstname", ""),
        email=post_data.get("email", ""),
        udf1=post_data.get("udf1", ""),
        udf2=post_data.get("udf2", ""),
        udf3=post_data.get("udf3", ""),
        udf4=post_data.get("udf4", ""),
        udf5=post_data.get("udf5", ""),
        additional_charges=post_data.get("additionalCharges", ""),
    )

    if not hmac.compare_digest(expected_hash, received_hash):
        # Unauthenticated post — leave the order alone so a forged callback
        # can't strand a real payment; reconciliation settles it.
        return None

    posted_amount = post_data.get("amount")
    if payu_status == "success" and posted_amount is not None:
        try:
            amount_matches = Decimal(str(posted_amount)) == Decimal(paise_to_amount_str(order.amount))
        except (InvalidOperation, ValueError):
            amount_matches = False
        if not amount_matches:
            logger.error("PayU amount mismatch for txnid %s", txnid)
            return None

    if payu_status != "success":
        order.status = PaymentOrder.Status.FAILED
        order.save(update_fields=["status"])
        return None

    _settle_order(order.pk, post_data.get("mihpayid", ""), received_hash)
    return order


@method_decorator(csrf_exempt, name="dispatch")
class PayUSuccessCallbackView(APIView):
    """PayU surl — browser POST after a successful payment."""

    permission_classes = []
    authentication_classes = []

    def post(self, request):
        order = _verify_and_settle_callback(request.POST.dict())
        if not order:
            return _frontend_redirect("/pricing", payment="failed")

        if order.topup_pack:
            return _frontend_redirect(
                "/dashboard",
                topup="success",
                credits=str(order.topup_credits),
            )
        return _frontend_redirect("/dashboard", upgraded="1")

    def get(self, request):
        # PayU normally POSTs; accept GET for easier local debugging.
        return self.post(request)


@method_decorator(csrf_exempt, name="dispatch")
class PayUFailureCallbackView(APIView):
    """PayU furl — browser POST after a failed/cancelled payment."""

    permission_classes = []
    authentication_classes = []

    def post(self, request):
        txnid = request.POST.get("txnid", "")
        if txnid:
            PaymentOrder.objects.filter(
                payu_txnid=txnid, status=PaymentOrder.Status.CREATED
            ).update(status=PaymentOrder.Status.FAILED)
        return _frontend_redirect("/pricing", payment="failed")

    def get(self, request):
        return self.post(request)
