"""A timeline source whose module fails to import (see test_timeline_export.py, EF-22)."""

import no_such_dependency  # type: ignore[import-not-found]  # noqa: F401
