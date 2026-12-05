from django.contrib import admin
from django.contrib.auth.admin import UserAdmin as BaseUserAdmin

from .models import User


@admin.register(User)
class UserAdmin(BaseUserAdmin):
    """Extend Django's built-in UserAdmin with our extra fields."""

    fieldsets = BaseUserAdmin.fieldsets + (  # type: ignore[operator]
        (
            "Subscription",
            {
                "fields": (
                    "subscription_plan",
                    "interviews_this_month",
                    "bonus_interviews",
                    "subscription_end_date",
                    "current_cycle_start",
                )
            },
        ),
    )
    fieldsets = fieldsets + (
        (
            "Verification",
            {"fields": ("is_email_verified", "auth_provider", "google_sub")},
        ),
        (
            "Marketing attribution",
            {"fields": ("signup_source", "signup_attribution")},
        ),
    )
    fieldsets += (
        ("Sponsorship", {"fields": (
            "sponsorship_campaign", "sponsorship_cycle_start", "sponsorship_interviews_used",
        )}),
    )

    def get_readonly_fields(self, request, obj=None):
        readonly = super().get_readonly_fields(request, obj)
        if request.user.is_superuser:
            return readonly
        return (*readonly, "is_staff", "is_superuser", "groups", "user_permissions", "can_view_analytics")

    def has_change_permission(self, request, obj=None):
        if obj and (obj.is_staff or obj.is_superuser) and not request.user.is_superuser:
            return False
        return super().has_change_permission(request, obj)

    def has_delete_permission(self, request, obj=None):
        if obj and (obj.pk == request.user.pk or ((obj.is_staff or obj.is_superuser) and not request.user.is_superuser)):
            return False
        return super().has_delete_permission(request, obj)

    list_display = (
        "username",
        "email",
        "subscription_plan",
        "interviews_this_month",
        "is_email_verified",
        "auth_provider",
        "signup_source",
        "is_staff",
        "can_view_analytics",
    )
    list_filter = BaseUserAdmin.list_filter + (  # type: ignore[operator]
        "subscription_plan",
        "is_email_verified",
        "auth_provider",
        "signup_source",
        "can_view_analytics",
    )
    fieldsets = fieldsets + (
        (
            "Product analytics",
            {"fields": ("can_view_analytics",)},
        ),
    )
    # Staff can reset a user's tours by setting this back to {} (they'll be
    # offered every tour again on their next visit).
    fieldsets = fieldsets + (
        (
            "Product tours",
            {"fields": ("tour_state",)},
        ),
    )
