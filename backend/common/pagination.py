"""Default list pagination: 25 items per page everywhere (D-05)."""

from rest_framework.pagination import PageNumberPagination


class StandardPagination(PageNumberPagination):
    page_size = 25
    page_size_query_param = None
    max_page_size = 25
