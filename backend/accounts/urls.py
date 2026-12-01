"""Account administration routes (no trailing slash, the coding conventions §5)."""

from rest_framework.routers import SimpleRouter

from accounts.views import UserViewSet

router = SimpleRouter(trailing_slash=False)
router.register("api/users", UserViewSet, basename="user")

urlpatterns = router.urls
