"""`make backup` / `make restore` (T-49): ENF-24, ENF-25, CA-08, D-56.

The scripts run for real (bash + gpg); only `docker` is replaced by a fake on PATH that plays
pg_dump, psql (row counts), the throwaway container and pg_restore, and logs every call.
"""

import hashlib
import os
import shutil
import subprocess
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

from conftest import ROOT, read

BACKUP = ROOT / "scripts" / "backup.sh"
RESTORE = ROOT / "scripts" / "restore.sh"
PASSPHRASE = "phrase-secrete-de-test-0123456789"  # noqa: S105 - test value
WRONG_PASSPHRASE = "mauvaise-phrase-secrete-0123456789"  # noqa: S105 - test value
# Fictitious dump: a marker that must never appear in clear on disk.
DUMP = b"PGDMP\x01fake-dump PATIENT-MARQUEUR-EN-CLAIR\n" + bytes(range(256))
COUNTS = "public.patients_patient\t12\npublic.scheduling_appointment\t30\n"

FAKE_DOCKER = r"""#!/usr/bin/env bash
# Fake docker CLI for the T-49 tests. Logs every call, one per line.
printf '%s\n' "$*" >>"$FAKE_DIR/calls.log"
args="$*"
case "$args" in
  "compose ps"*) printf '%s\n' "${FAKE_SERVICES-postgres}" ;;
  "compose exec -T postgres sh -c pg_dump"*) cat "$FAKE_DIR/dump.bin" ;;
  "compose exec -T postgres sh -c psql"*)
    cat >/dev/null
    n=$(cat "$FAKE_DIR/psql.n" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" >"$FAKE_DIR/psql.n"
    if [ "$n" -ge 2 ] && [ -f "$FAKE_DIR/counts.after" ]; then cat "$FAKE_DIR/counts.after"
    else cat "$FAKE_DIR/counts.tsv"; fi ;;
  "run "*) echo fake-container-id ;;
  "exec "*" pg_isready"*) exit 0 ;;
  "exec -i "*" pg_restore"*) cat >"$FAKE_DIR/restored.bin" ;;
  "exec -i "*" psql"*) cat >/dev/null; cat "$FAKE_DIR/counts.restored" ;;
  "rm -f "*) : ;;
  *) echo "fake docker: appel inattendu: $args" >&2; exit 99 ;;
esac
"""


def _bash() -> str:
    # Next to `sh` (Git Bash on Windows): never the WSL launcher of System32.
    sh = shutil.which("sh")
    found = shutil.which("bash", path=str(Path(sh).parent)) if sh else shutil.which("bash")
    if found is None:  # pragma: no cover - Git Bash / bash is a documented prerequisite
        pytest.fail("bash introuvable : installer Git Bash (README, prérequis).")
    return found


@pytest.fixture
def env(tmp_path: Path) -> Iterator[dict[str, Any]]:
    if shutil.which("gpg") is None:  # pragma: no cover - Git Bash and ubuntu ship gpg
        pytest.fail("gpg introuvable (Git Bash sous Windows, paquet gnupg sous Linux).")
    fake = tmp_path / "fake"
    (fake / "bin").mkdir(parents=True)
    docker = fake / "bin" / "docker"
    docker.write_bytes(FAKE_DOCKER.encode())
    docker.chmod(0o755)
    (fake / "dump.bin").write_bytes(DUMP)
    (fake / "counts.tsv").write_text(COUNTS, encoding="utf-8", newline="\n")
    (fake / "counts.restored").write_text(COUNTS, encoding="utf-8", newline="\n")
    gnupg = tmp_path / "gnupg"
    gnupg.mkdir(mode=0o700)
    variables = {
        **os.environ,
        "PATH": f"{docker.parent}{os.pathsep}{os.environ['PATH']}",
        "FAKE_DIR": fake.as_posix(),
        "BACKUP_DIR": (tmp_path / "backups").as_posix(),
        "ENV_FILE": (tmp_path / "missing.env").as_posix(),
        "BACKUP_PASSPHRASE": PASSPHRASE,
        "GNUPGHOME": gnupg.as_posix(),
    }
    yield {"vars": variables, "fake": fake, "backups": tmp_path / "backups", "tmp": tmp_path}
    subprocess.run(
        ["gpgconf", "--kill", "gpg-agent"],  # noqa: S607
        env=variables,
        capture_output=True,
        check=False,
    )


def _run(
    env: dict[str, Any], script: Path, *args: str, **extra: str
) -> subprocess.CompletedProcess[str]:
    return subprocess.run(  # noqa: S603 - fixed arguments, test only
        [_bash(), script.as_posix(), *args],
        env={**env["vars"], **extra},
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
        timeout=120,
    )


def _backup(env: dict[str, Any]) -> Path:
    result = _run(env, BACKUP)
    assert result.returncode == 0, result.stderr
    files = sorted(env["backups"].glob("medicab-*.dump.gpg"))
    assert len(files) == 1
    return files[0]


def _calls(env: dict[str, Any]) -> list[str]:
    return (env["fake"] / "calls.log").read_text(encoding="utf-8").splitlines()


# --- make backup (ENF-24) ---


def test_enf24_backup_is_encrypted_and_no_plaintext_written(env: dict[str, Any]) -> None:
    backup = _backup(env)
    for path in env["tmp"].rglob("*"):
        if path.is_file() and env["fake"] not in path.parents:
            assert b"PATIENT-MARQUEUR-EN-CLAIR" not in path.read_bytes(), path
            assert PASSPHRASE.encode() not in path.read_bytes(), path
    assert not backup.read_bytes().startswith(b"PGDMP")
    # pg_dump in custom format, run inside the stack's postgres service.
    assert any("pg_dump" in c and "--format=custom" in c for c in _calls(env))


def test_enf24_backup_refuses_empty_passphrase(env: dict[str, Any]) -> None:
    result = _run(env, BACKUP, BACKUP_PASSPHRASE="")
    assert result.returncode == 1
    assert "BACKUP_PASSPHRASE vide" in result.stderr
    assert not env["backups"].exists() or list(env["backups"].glob("*")) == []


def test_enf24_backup_reads_passphrase_from_env_file(env: dict[str, Any]) -> None:
    env_file = env["tmp"] / ".env"
    env_file.write_text(f"FOO=bar\r\nBACKUP_PASSPHRASE={PASSPHRASE}\r\n", encoding="utf-8")
    result = _run(env, BACKUP, BACKUP_PASSPHRASE="", ENV_FILE=env_file.as_posix())
    assert result.returncode == 0, result.stderr
    # Same passphrase (CR stripped): the restore decrypts it.
    assert _run(env, RESTORE).returncode == 0


def test_enf24_backup_writes_counts_manifest_and_checksum(env: dict[str, Any]) -> None:
    backup = _backup(env)
    manifest = Path(f"{backup}.counts.tsv").read_text(encoding="utf-8")
    assert manifest == COUNTS
    checksum = Path(f"{backup}.sha256").read_text(encoding="utf-8").split()
    assert checksum[1] == backup.name
    assert checksum[0] == hashlib.sha256(backup.read_bytes()).hexdigest()


def test_enf24_backup_fails_when_db_changes_during_dump(env: dict[str, Any]) -> None:
    (env["fake"] / "counts.after").write_text(COUNTS.replace("\t12", "\t13"), encoding="utf-8")
    result = _run(env, BACKUP)
    assert result.returncode == 1
    assert "modifiée pendant la sauvegarde" in result.stderr
    assert list(env["backups"].glob("*")) == []


def test_enf24_backup_fails_when_postgres_is_not_running(env: dict[str, Any]) -> None:
    result = _run(env, BACKUP, FAKE_SERVICES="redis")
    assert result.returncode == 1
    assert "make up" in result.stderr
    assert not any("pg_dump" in c for c in _calls(env))


# --- make restore (ENF-25, CA-08) ---


def test_enf25_restore_round_trip_restores_exact_dump_in_isolated_container(
    env: dict[str, Any],
) -> None:
    _backup(env)
    result = _run(env, RESTORE)
    assert result.returncode == 0, result.stderr
    assert (env["fake"] / "restored.bin").read_bytes() == DUMP
    calls = _calls(env)
    run = next(c for c in calls if c.startswith("run "))
    assert "--network none" in run and "--rm" in run and "medicab/postgres:local" in run
    assert "-v " not in run and "--volume" not in run
    # The throwaway password is not on the command line.
    assert "POSTGRES_PASSWORD=" not in run
    restore = next(c for c in calls if "pg_restore" in c)
    assert "--exit-on-error" in restore and restore.startswith("exec -i medicab-restore-")
    # Never the stack's database.
    assert not any(c.startswith("compose") and "pg_restore" in c for c in calls)
    assert calls[-1].startswith("rm -f medicab-restore-")


def test_enf25_restore_rejects_wrong_passphrase(env: dict[str, Any]) -> None:
    _backup(env)
    result = _run(env, RESTORE, BACKUP_PASSPHRASE=WRONG_PASSPHRASE)
    assert result.returncode == 1
    assert "échec du déchiffrement" in result.stderr
    assert DUMP not in (env["fake"] / "restored.bin").read_bytes()


def test_enf25_restore_rejects_tampered_backup(env: dict[str, Any]) -> None:
    backup = _backup(env)
    data = bytearray(backup.read_bytes())
    data[-1] ^= 0xFF
    backup.write_bytes(bytes(data))
    result = _run(env, RESTORE)
    assert result.returncode == 1
    assert "altérée" in result.stderr
    assert not any(c.startswith("run ") for c in _calls(env))


def test_enf25_restore_removes_container_when_restore_fails(env: dict[str, Any]) -> None:
    _backup(env)
    _run(env, RESTORE, BACKUP_PASSPHRASE=WRONG_PASSPHRASE)
    assert _calls(env)[-1].startswith("rm -f medicab-restore-")


def test_enf25_restore_picks_latest_backup_by_default(env: dict[str, Any]) -> None:
    older = _backup(env)
    newer = env["backups"] / "medicab-29991231T235959Z.dump.gpg"
    for suffix in ("", ".sha256", ".counts.tsv"):
        shutil.copyfile(f"{older}{suffix}", f"{newer}{suffix}")
    checksum = Path(f"{newer}.sha256")
    checksum.write_text(
        checksum.read_text(encoding="utf-8").replace(older.name, newer.name), encoding="utf-8"
    )
    result = _run(env, RESTORE)
    assert result.returncode == 0, result.stderr
    assert Path(f"{newer}.restore.md").exists()
    assert not Path(f"{older}.restore.md").exists()


def test_enf25_restore_without_backup_says_so(env: dict[str, Any]) -> None:
    result = _run(env, RESTORE)
    assert result.returncode == 1
    assert "aucune sauvegarde" in result.stderr


def test_ca08_restore_check_fails_on_row_count_mismatch(env: dict[str, Any]) -> None:
    backup = _backup(env)
    (env["fake"] / "counts.restored").write_text(COUNTS.replace("\t30", "\t29"), encoding="utf-8")
    result = _run(env, RESTORE)
    assert result.returncode == 1
    report = Path(f"{backup}.restore.md").read_text(encoding="utf-8")
    assert "**ÉCHEC**" in report
    assert "| `public.scheduling_appointment` | 30 | 29 | ÉCART |" in report


def test_ca08_restore_check_fails_when_a_table_is_missing(env: dict[str, Any]) -> None:
    backup = _backup(env)
    (env["fake"] / "counts.restored").write_text("public.patients_patient\t12\n", encoding="utf-8")
    assert _run(env, RESTORE).returncode == 1
    report = Path(f"{backup}.restore.md").read_text(encoding="utf-8")
    assert "| `public.scheduling_appointment` | 30 | — | ÉCART |" in report


def test_ca08_restore_report_lists_every_table_and_verdict(env: dict[str, Any]) -> None:
    _backup(env)
    report = env["tmp"] / "rapport.md"
    result = _run(env, RESTORE, REPORT=report.as_posix())
    assert result.returncode == 0, result.stderr
    text = report.read_text(encoding="utf-8")
    assert text.startswith("# Rapport de restauration MediCAB (CA-08)")
    assert "| **Verdict** | **RÉUSSIE** |" in text
    assert "| `public.patients_patient` | 12 | 12 | OK |" in text
    assert "| `public.scheduling_appointment` | 30 | 30 | OK |" in text
    assert "| Tables comparées | 2 (dont 0 en écart) |" in text
    assert "RTO ≤ 1 h : respecté" in text
    assert "sans réseau" in text


# --- Wiring ---


def test_enf25_restore_image_matches_compose_postgres_image(services: dict[str, Any]) -> None:
    assert "RESTORE_IMAGE=${RESTORE_IMAGE:-" + services["postgres"]["image"] + "}" in read(RESTORE)


def test_enf24_makefile_backup_and_restore_call_the_scripts() -> None:
    makefile = read(ROOT / "Makefile")
    assert "backup: ## " in makefile and "\t@bash scripts/backup.sh" in makefile
    assert "restore: ## " in makefile and "bash scripts/restore.sh $(BACKUP)" in makefile


def test_ef56_backend_reads_backups_read_only(services: dict[str, Any]) -> None:
    # Only the date of the last backup is shown (EF-56): the backend can never write there.
    assert "./backups:/backups:ro" in services["backend"]["volumes"]
    mounts = [v for s in services.values() for v in s.get("volumes", []) if "backups" in str(v)]
    assert mounts == ["./backups:/backups:ro"]
    assert "@mkdir -p backups" in read(ROOT / "Makefile")


def test_d56_no_scheduled_backup_container_or_ci_job(services: dict[str, Any]) -> None:
    assert "backup" not in services
    assert "backup" not in read(ROOT / ".github" / "workflows" / "ci.yml").lower()
