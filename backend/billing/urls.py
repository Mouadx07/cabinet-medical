"""Billing routes (no trailing slash, the coding conventions §5)."""

from django.urls import path
from rest_framework.routers import SimpleRouter

from billing.views import (
    BillingActListView,
    CashClosingPdfView,
    CashClosingView,
    InvoiceViewSet,
    PatientBalanceView,
    PaymentViewSet,
)

router = SimpleRouter(trailing_slash=False)
router.register("api/invoices", InvoiceViewSet, basename="invoice")
router.register("api/payments", PaymentViewSet, basename="payment")

urlpatterns = [
    path("api/billing/acts", BillingActListView.as_view(), name="billing-acts"),
    path(
        "api/billing/patients/<uuid:pk>",
        PatientBalanceView.as_view(),
        name="billing-patient-balance",
    ),
    path("api/billing/cash-closing", CashClosingView.as_view(), name="billing-cash-closing"),
    path(
        "api/billing/cash-closing/pdf",
        CashClosingPdfView.as_view(),
        name="billing-cash-closing-pdf",
    ),
    *router.urls,
]
