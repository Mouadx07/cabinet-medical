"""Chatter of a record: tracked field changes + internal notes, newest first (D-07, D-12, D-13).

No attachments here (D-07): medical attachments stay in the clinical record (EF-24).

Each app that shows a chatter adds one route to its own urls, with the matrix actions needed
to read the feed and to add a note (`audit.views.chatter_route`):

    chatter_route("patient", "patients.patient", view="patients.view", note="patients.manage")
    → GET/POST /api/chatter/patient/<uuid>
"""

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from django.apps import apps
from django.core.exceptions import FieldDoesNotExist
from django.db import models
from django.db.models import Q

from accounts.models import User
from audit.models import AuditEvent, InternalNote
from common.permissions_matrix import Perm, check_action, permission_for
from common.serializers import CLINICAL_ACTION

PAGE_SIZE = 25  # D-05


@dataclass(frozen=True)
class ChatterTarget:
    slug: str
    model_label: str
    view_action: str
    note_action: str

    def __post_init__(self) -> None:
        check_action(self.view_action)
        check_action(self.note_action)
        apps.get_model(self.model_label)  # fails early on a typo

    @property
    def model(self) -> type[models.Model]:
        return apps.get_model(self.model_label)


def author_payload(user: User | None) -> dict[str, Any] | None:
    if user is None:
        return None
    return {"id": user.pk, "name": user.get_full_name() or user.email}


def _field_label(model: type[models.Model], name: str) -> str:
    try:
        return str(getattr(model._meta.get_field(name), "verbose_name", name))
    except FieldDoesNotExist:
        return name


def _change_entry(event: AuditEvent, model: type[models.Model], sees_clinical: bool) -> Any:
    changes = []
    for change in event.details.get("changes", []):
        if change.get("clinical") and not sees_clinical:
            continue  # RG-30: clinical fields are absent for non-doctors
        changes.append({**change, "label": _field_label(model, change["field"])})
    if not changes:
        return None
    return {
        "kind": "change",
        "id": str(event.pk),
        "created_at": event.created_at,
        "author": author_payload(event.actor),
        "action": event.action,
        "changes": changes,
    }


def note_entry(note: InternalNote) -> dict[str, Any]:
    return {
        "kind": "note",
        "id": str(note.pk),
        "created_at": note.created_at,
        "author": author_payload(note.author),
        "text": note.text,
    }


# Page cursor: "<created_at ISO>|<kind>|<id>" of the last entry shown. Entries are ordered by
# (created_at, kind, id) descending — notes before changes at the same instant — so entries
# that share a timestamp are neither skipped nor repeated across pages.
_KIND_RANK = {"change": 0, "note": 1}


@dataclass(frozen=True)
class Cursor:
    created_at: datetime
    kind: str
    id: Any  # int for a change (AuditEvent), UUID for a note

    def encode(self) -> str:
        return f"{self.created_at.isoformat()}|{self.kind}|{self.id}"

    @classmethod
    def decode(cls, raw: str) -> "Cursor":
        """Raises ValueError on anything but a cursor produced by `encode`."""
        stamp, kind, raw_id = raw.split("|")
        created_at = datetime.fromisoformat(stamp)
        if created_at.tzinfo is None or kind not in _KIND_RANK:
            raise ValueError(raw)
        return cls(created_at, kind, int(raw_id) if kind == "change" else uuid.UUID(raw_id))


def _sort_key(row: AuditEvent | InternalNote) -> tuple[datetime, int, Any]:
    kind = "note" if isinstance(row, InternalNote) else "change"
    return (row.created_at, _KIND_RANK[kind], row.pk)


def _after(cursor: Cursor, kind: str) -> Q:
    """Rows of `kind` that come after `cursor` in the descending order."""
    older = Q(created_at__lt=cursor.created_at)
    if kind == cursor.kind:
        return older | Q(created_at=cursor.created_at, id__lt=cursor.id)
    if _KIND_RANK[kind] < _KIND_RANK[cursor.kind]:
        return older | Q(created_at=cursor.created_at)
    return older


def feed(
    target: ChatterTarget, object_id: Any, user: Any, cursor: Cursor | None = None
) -> dict[str, Any]:
    """One page (25) of the chatter, merged from both sources, after `cursor`.

    `next_cursor` is the cursor of the next page, or None on the last page.
    """
    resource_id = str(object_id)
    events = AuditEvent.objects.filter(
        resource_type=target.model_label, resource_id=resource_id, details__has_key="changes"
    ).select_related("actor")
    notes = InternalNote.objects.filter(
        resource_type=target.model_label, resource_id=resource_id
    ).select_related("author")
    if cursor is not None:
        events = events.filter(_after(cursor, "change"))
        notes = notes.filter(_after(cursor, "note"))
    rows: list[AuditEvent | InternalNote] = [
        *events.order_by("-created_at", "-id")[: PAGE_SIZE + 1],
        *notes.order_by("-created_at", "-id")[: PAGE_SIZE + 1],
    ]
    rows.sort(key=_sort_key, reverse=True)
    page, more = rows[:PAGE_SIZE], len(rows) > PAGE_SIZE

    sees_clinical = permission_for(user, CLINICAL_ACTION) == Perm.YES
    model = target.model
    results = []
    for row in page:
        entry = (
            note_entry(row)
            if isinstance(row, InternalNote)
            else _change_entry(row, model, sees_clinical)
        )
        if entry is not None:
            results.append(entry)
    next_cursor = None
    if more:
        last = page[-1]
        kind = "note" if isinstance(last, InternalNote) else "change"
        next_cursor = Cursor(last.created_at, kind, last.pk).encode()
    return {"results": results, "next_cursor": next_cursor}


def add_note(target: ChatterTarget, object_id: Any, author: User, text: str) -> InternalNote:
    return InternalNote.objects.create(
        author=author, resource_type=target.model_label, resource_id=str(object_id), text=text
    )
