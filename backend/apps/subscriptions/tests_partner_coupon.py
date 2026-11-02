from decimal import Decimal

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from apps.enterprise.models import ReferralPartner
from apps.subscriptions.models import PaymentOrder
from apps.subscriptions.plans import amount_for

User = get_user_model()


@override_settings(
    PAYU_MERCHANT_KEY="test-key",
    PAYU_MERCHANT_SALT="test-salt",
    BACKEND_URL="http://localhost:8000",
    FRONTEND_URL="http://localhost:3000",
)
class PartnerCouponOrderTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            username="buyer",
            email="buyer@test.com",
            password="pw12345!",
        )
        self.partner = ReferralPartner.objects.create(
            name="Campus",
            contact_email="campus@test.com",
            contact_phone="+91 90000 00000",
            code="CAMPUS10",
            candidate_discount_percent=10,
            status=ReferralPartner.Status.ACTIVE,
        )
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def test_create_order_applies_partner_discount(self):
        list_paise = amount_for("pro")
        res = self.client.post(
            "/api/subscriptions/create-order/",
            {"plan": "pro", "partner_code": "campus10"},
            format="json",
        )
        self.assertEqual(res.status_code, 201)
        body = res.json()
        self.assertEqual(body["discount_percent"], 10)
        self.assertEqual(body["partner_code"], "CAMPUS10")
        expected = int(Decimal(list_paise) * Decimal("0.9"))
        self.assertEqual(body["amount"], f"{expected / 100:.2f}")

        order = PaymentOrder.objects.get(payu_txnid=body["txnid"])
        self.assertEqual(order.amount, expected)
        self.assertEqual(order.list_amount_paise, list_paise)
        self.assertEqual(order.partner_code, "CAMPUS10")

    def test_create_order_rejects_invalid_coupon(self):
        res = self.client.post(
            "/api/subscriptions/create-order/",
            {"plan": "pro", "coupon_code": "missing"},
            format="json",
        )
        self.assertEqual(res.status_code, 400)


@override_settings(
    PAYU_MERCHANT_KEY="test-key",
    PAYU_MERCHANT_SALT="test-salt",
    BACKEND_URL="http://localhost:8000",
    FRONTEND_URL="http://localhost:3000",
)
class PlatformFreePurchaseTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="b2", email="b2@test.com", password="pw12345!")
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def _order(self, plan):
        return self.client.post("/api/subscriptions/create-order/", {"plan": plan}, format="json")

    @override_settings(PLATFORM_FREE=True)
    def test_only_ats_unlimited_is_sold(self):
        res = self._order("pro")
        self.assertEqual(res.status_code, 201)
        self.assertIn("ATS Unlimited", res.json()["productinfo"])
        for plan in ("premium", "max"):
            self.assertEqual(self._order(plan).status_code, 400)
        res = self.client.post("/api/subscriptions/topup/create-order/", {"pack": "spark"}, format="json")
        self.assertEqual(res.status_code, 400)
        self.assertEqual(PaymentOrder.objects.count(), 1)

    @override_settings(PLATFORM_FREE=False)
    def test_all_plans_and_topups_sold_when_not_free(self):
        for plan in ("pro", "premium", "max"):
            self.assertEqual(self._order(plan).status_code, 201)
        res = self.client.post("/api/subscriptions/topup/create-order/", {"pack": "spark"}, format="json")
        self.assertEqual(res.status_code, 201)


@override_settings(
    PAYU_MERCHANT_KEY="test-key",
    PAYU_MERCHANT_SALT="test-salt",
    BACKEND_URL="http://localhost:8000",
    FRONTEND_URL="http://localhost:3000",
)
class YearlyBillingTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="yr", email="yr@test.com", password="pw12345!")
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def test_yearly_order_is_priced_and_recorded(self):
        res = self.client.post("/api/subscriptions/create-order/", {"plan": "pro", "billing": "yearly"},
                               format="json")
        self.assertEqual(res.status_code, 201, res.json())
        self.assertEqual(res.json()["amount"], "1990.00")
        self.assertEqual(res.json()["billing"], "yearly")
        order = PaymentOrder.objects.get(payu_txnid=res.json()["txnid"])
        self.assertEqual((order.amount, order.billing), (199000, "yearly"))

    def test_monthly_is_the_default(self):
        res = self.client.post("/api/subscriptions/create-order/", {"plan": "pro"}, format="json")
        self.assertEqual(res.json()["amount"], "199.00")
        self.assertEqual(PaymentOrder.objects.get().billing, "monthly")

    def test_rejects_unknown_billing(self):
        res = self.client.post("/api/subscriptions/create-order/", {"plan": "pro", "billing": "weekly"},
                               format="json")
        self.assertEqual(res.status_code, 400)

    def test_yearly_payment_runs_365_days_and_extends_an_active_plan(self):
        from datetime import timedelta

        from django.utils import timezone

        from apps.subscriptions.views import _settle_order

        now = timezone.now()
        User.objects.filter(pk=self.user.pk).update(subscription_plan="pro",
                                                     subscription_end_date=now + timedelta(days=10))
        order = PaymentOrder.objects.create(user=self.user, payu_txnid="t1", amount=199000, plan="pro",
                                            billing="yearly")
        _settle_order(order.pk, "pay1")
        self.user.refresh_from_db()
        days_left = (self.user.subscription_end_date - now).days
        self.assertIn(days_left, (374, 375))

