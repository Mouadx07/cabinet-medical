"""Settings shared by every environment (T-02).

Everything that differs between machines comes from environment variables (ENF-08).
`dev.py`, `prod.py` and `test.py` import this module and override what they need.
"""

from datetime import timedelta
from pathlib import Path

from celery.schedules import crontab

from config.env import env, env_bool, env_list

BASE_DIR = Path(__file__).resolve().parent.parent.parent

# --- Core ---------------------------------------------------------------------------------
SECRET_KEY = env("DJANGO_SECRET_KEY")  # validated in dev.py / prod.py
DEBUG = False
# `backend`: Host header of the Prometheus scrape on the internal `metrics` network (ENF-26).
ALLOWED_HOSTS = [*env_list("DJANGO_ALLOWED_HOSTS", "localhost"), "backend"]
APP_ORIGIN = env("APP_ORIGIN", "https://localhost")

# Convention: API URLs never end with a slash (the coding conventions §5). No silent redirects.
APPEND_SLASH = False

INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "django.contrib.auth",
    "django.contrib.staticfiles",
    "django.contrib.postgres",
    "rest_framework",
    "django_filters",
    "drf_spectacular",
    "drf_spectacular_sidecar",
    # Refresh-token revocation (RG-02, T-08); rotation is configured by T-09 (D-17).
    "rest_framework_simplejwt.token_blacklist",
    # MediCAB
    "common",
    "accounts",
    "patients",
    "records",
    "scheduling",
    "consultations",
    "prescriptions",
    "documents",
    "billing",
    "audit",
    "settings_app",
    "dashboards",
    "ai_gateway",
    "predictions",
]

MIDDLEWARE = [
    # ENF-26 (T-64): first, so the request duration covers the whole stack.
    "common.metrics.MetricsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "common.request_context.RequestContextMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "common.cache_control.NoStoreMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {"context_processors": ["django.template.context_processors.request"]},
    }
]

# Client IP (D-22): `X-Real-IP` is trusted only from these peers (IPs, networks or host names).
# Default: the nginx service, the single entry point; the backend shares no other network.
TRUSTED_PROXIES = env_list("TRUSTED_PROXIES", "nginx")

# --- Database (PostgreSQL 16 only: extensions and exclusion constraints, D-31) --------------
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": env("POSTGRES_DB", "medicab"),
        "USER": env("POSTGRES_USER", "medicab"),
        "PASSWORD": env("POSTGRES_PASSWORD"),
        "HOST": env("POSTGRES_HOST", "postgres"),
        "PORT": env("POSTGRES_PORT", "5432"),
        "CONN_MAX_AGE": 60,
        "CONN_HEALTH_CHECKS": True,
    }
}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# --- Cache: Redis, shared by every worker (throttling D-22) -------------------------------
CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.redis.RedisCache",
        "LOCATION": env("REDIS_URL", "redis://redis:6379/0"),
        "KEY_PREFIX": "medicab",
        "TIMEOUT": 300,
    }
}

# --- Accounts (D-32: custom user before the first migration) --------------------------------
AUTH_USER_MODEL = "accounts.User"
PASSWORD_HASHERS = [
    "django.contrib.auth.hashers.Argon2PasswordHasher",
    "django.contrib.auth.hashers.PBKDF2PasswordHasher",
    "django.contrib.auth.hashers.PBKDF2SHA1PasswordHasher",
    "django.contrib.auth.hashers.ScryptPasswordHasher",
]
# Password policy (RG-03): 12 characters minimum, not a common password, not one of the last 3
# (D-34, history in accounts.PasswordHistory). Hashed with Argon2 (first hasher above).
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {
        "NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
        "OPTIONS": {"min_length": 12},
    },
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
    {"NAME": "accounts.validators.PasswordHistoryValidator"},
]

# --- Locale and time (RG-29: stored UTC, displayed in Casablanca) ---------------------------
LANGUAGE_CODE = "fr"
TIME_ZONE = "Africa/Casablanca"
USE_I18N = True
USE_TZ = True

# --- Static files (Swagger UI assets from drf-spectacular-sidecar) -----------------------
# Under /api/ so that the single nginx route `/api` reaches them (T-05).
STATIC_URL = "/api/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

# --- Security headers that do not depend on the proxy (CSP and HSTS: nginx, ENF-02/03) -------
X_FRAME_OPTIONS = "DENY"
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"

# --- Cookie flags (ENF-04). The only cookie set today is the refresh token (accounts.auth_views);
# Django's session and CSRF cookies are unused, hardened anyway in case an app ever sets them.
SESSION_COOKIE_SECURE = True
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Strict"
CSRF_COOKIE_SECURE = True
CSRF_COOKIE_HTTPONLY = True
CSRF_COOKIE_SAMESITE = "Strict"

# --- Django REST Framework -------------------------------------------------------------
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "rest_framework_simplejwt.authentication.JWTAuthentication",
    ],
    # Deny by default (§3.3): a view must map its actions to the matrix (common.permissions)
    # or be marked PublicEndpoint. Unauthenticated → 401, not allowed → 403.
    "DEFAULT_PERMISSION_CLASSES": ["common.permissions.MatrixPermission"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
    "DEFAULT_PAGINATION_CLASS": "common.pagination.StandardPagination",
    "PAGE_SIZE": 25,  # D-05
    "DEFAULT_FILTER_BACKENDS": ["django_filters.rest_framework.DjangoFilterBackend"],
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "EXCEPTION_HANDLER": "common.errors.exception_handler",
    "UNAUTHENTICATED_USER": None,
}

# --- Authentication (D-17, D-20, D-22, ADR-0004) -------------------------------------------
# Access token 15 min (in memory); refresh token in an httpOnly cookie, sliding 30 min,
# absolute 12 h, rotated with a 10 s grace. The refresh flow lives in accounts.auth_services.
SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=15),
    "REFRESH_TOKEN_LIFETIME": timedelta(minutes=30),
    "ROTATE_REFRESH_TOKENS": True,
    "BLACKLIST_AFTER_ROTATION": True,
    "UPDATE_LAST_LOGIN": False,
    "AUTH_HEADER_TYPES": ("Bearer",),
    "USER_ID_FIELD": "id",
    "USER_ID_CLAIM": "user_id",
}
AUTH_SESSION_MAX_AGE = timedelta(hours=12)
AUTH_ROTATION_GRACE = timedelta(seconds=10)
AUTH_REFRESH_COOKIE = "medicab_refresh"
AUTH_COOKIE_PATH = "/api/auth"
AUTH_CSRF_HEADER_VALUE = "MediCAB"  # X-Requested-With on cookie endpoints (D-20)
# ENF-05 / D-22: login attempts per minute and per client IP (counter in the Redis cache).
LOGIN_THROTTLE_RATE = env("LOGIN_THROTTLE_RATE", "10/min")
# RG-01 / D-44: 5 failures in a streak of 15 min lock the account for 15 min.
LOGIN_MAX_FAILURES = 5
LOGIN_FAILURE_WINDOW = timedelta(minutes=15)
LOGIN_LOCK_DURATION = timedelta(minutes=15)
# EF-06: password reset links are valid 30 min (single use: the token covers the hash).
PASSWORD_RESET_TIMEOUT = 30 * 60

# --- Supervision (ENF-26, D-66, T-64) -------------------------------------------------------
# Prometheus of the optional `monitoring` compose profile, probed on the internal `metrics`
# network (system health, EF-56); Grafana is published on the server's loopback only.
PROMETHEUS_URL = env("PROMETHEUS_URL", "http://prometheus:9090")
GRAFANA_URL = env("GRAFANA_URL", "http://127.0.0.1:3000")

# --- AI service (cahier §7, D-29, T-34) ----------------------------------------------------
# Reached only from Django, on the internal network, with the shared X-Service-Token (IA-01).
# An empty token means "not configured": every draft then answers `ai_unavailable`.
AI_SERVICE_URL = env("AI_SERVICE_URL", "http://ai-service:8001")
AI_SERVICE_TOKEN = env("AI_SERVICE_TOKEN")
# IA-04: "service down" is known in under 3 s.
AI_SERVICE_CONNECT_TIMEOUT = 2.0
# Above the ai-service draft deadline (AI_DRAFT_TIMEOUT = 120 s), below gunicorn --timeout
# (150 s) and nginx proxy_read_timeout (150 s), so the ai-service answers `ai_timeout` itself.
AI_SERVICE_READ_TIMEOUT = float(env("AI_SERVICE_READ_TIMEOUT", "130"))
# IA-08: AI calls per minute and per user (counter in the Redis cache, like D-22).
AI_THROTTLE_RATE = env("AI_THROTTLE_RATE", "10/min")
# Dictation (T-51, D-59): one recording ≤ 60 s; same body cap as the ai-service (3 MiB).
AI_TRANSCRIBE_MAX_BYTES = 3 * 1024 * 1024

# --- E-mail (Mailpit in dev, D-28) ---------------------------------------------------------
EMAIL_BACKEND = "django.core.mail.backends.smtp.EmailBackend"
EMAIL_HOST = env("EMAIL_HOST", "mailpit")
EMAIL_PORT = int(env("EMAIL_PORT", "1025"))
EMAIL_TIMEOUT = 5
DEFAULT_FROM_EMAIL = env("DEFAULT_FROM_EMAIL", "no-reply@medicab.local")
# Lock and reset e-mails leave after the response (no timing leak, D-16; accounts.mailer).
MAIL_SEND_IN_BACKGROUND = True

# --- Celery: appointment reminders (T-56, EF-66, D-30) -------------------------------------
# Worker and beat run the backend image (compose services `worker` and `beat`). Redis db 1 is
# the broker (db 0 is the cache). No result backend: the outcome of a send is the audit event.
CELERY_BROKER_URL = env("CELERY_BROKER_URL", "redis://redis:6379/1")
CELERY_BROKER_CONNECTION_RETRY_ON_STARTUP = True
CELERY_TASK_IGNORE_RESULT = True
CELERY_TIMEZONE = TIME_ZONE  # crontab hours are Africa/Casablanca hours
CELERY_BEAT_SCHEDULE = {
    # EF-66: « envoyé la veille à 18 h ». A run delayed past midnight would remind the wrong
    # day (tomorrow is computed when the task runs), so the message expires after 6 h.
    "appointment-reminders": {
        "task": "scheduling.send_appointment_reminders",
        "schedule": crontab(hour=18, minute=0),
        "options": {"expires": 6 * 3600},
    },
}

# --- System health (EF-56, T-42) ----------------------------------------------------------
# Deployed version, shown on the administrator's dashboard and in the OpenAPI schema.
APP_VERSION = env("APP_VERSION", "0.1.0")
# Where the backup container (T-49) writes the encrypted dumps; the newest file's date is the
# « dernière sauvegarde ». Missing or empty: no backup yet.
BACKUP_DIR = env("BACKUP_DIR", "/backups")

# --- No-show forecast (EF-74, D-65, T-62) --------------------------------------------------
# `manage.py train_noshow` writes the model and its metadata here (named volume `ml-models`).
ML_MODELS_DIR = env("ML_MODELS_DIR", "/ml-models")
# Levels of a forecast: below MEDIUM « faible », below HIGH « moyen », else « élevé ».
NOSHOW_THRESHOLD_MEDIUM = float(env("NOSHOW_THRESHOLD_MEDIUM", "0.10"))
NOSHOW_THRESHOLD_HIGH = float(env("NOSHOW_THRESHOLD_HIGH", "0.25"))

# --- OpenAPI (ENF-29) ----------------------------------------------------------------------
# /api/schema and /api/docs are served only when enabled (on in dev/test, off by default in
# prod; set API_DOCS_ENABLED=true to show them in the demo environment).
API_DOCS_ENABLED = env_bool("API_DOCS_ENABLED", False)
SPECTACULAR_SETTINGS = {
    "TITLE": "MediCAB API",
    "DESCRIPTION": "API du système d’information du cabinet médical MediCAB.",
    "VERSION": APP_VERSION,
    "SERVE_INCLUDE_SCHEMA": False,
    # Reachable without login when API_DOCS_ENABLED is on (explicit public marker, T-10).
    "SERVE_PERMISSIONS": ["common.permissions.PublicEndpoint"],
    "COMPONENT_SPLIT_REQUEST": True,
    "SCHEMA_PATH_PREFIX": r"/api",
    # Self-hosted Swagger UI: no CDN, compatible with a strict CSP.
    "SWAGGER_UI_DIST": "SIDECAR",
    "SWAGGER_UI_FAVICON_HREF": "SIDECAR",
    "REDOC_DIST": "SIDECAR",
    "ENUM_NAME_OVERRIDES": {
        "ServiceStateEnum": "common.schemas.SERVICE_STATES",
        "StatusEnum": "common.schemas.HEALTH_STATES",
        "UserStatusEnum": "accounts.serializers.UserStatus.CHOICES",
        "RoleEnum": "accounts.models.Role",
        "AuditActionEnum": "audit.models.AuditAction",
        "AuditResultEnum": "audit.models.AuditResult",
        "NoShowLevelEnum": "predictions.services.LEVELS",
        "NoShowFeatureEnum": "predictions.services.FEATURES",
        "NoShowModelKindEnum": "predictions.services.MODEL_KINDS",
        "HomeCardKeyEnum": "dashboards.serializers.CARD_KEYS",
        "NotificationKeyEnum": "dashboards.serializers.NOTICE_KEYS",
        "AppIdEnum": "dashboards.serializers.APP_IDS",
        "DashboardKindEnum": "dashboards.serializers.DASHBOARD_KINDS",
        "PeriodKeyEnum": "dashboards.serializers.PERIOD_KEYS",
        "KpiUnitEnum": "dashboards.serializers.KPI_UNITS",
        "HealthServiceKeyEnum": "dashboards.serializers.SERVICE_KEYS",
        "HealthServiceStatusEnum": "dashboards.serializers.SERVICE_STATUSES",
        "PatientStatusEnum": "patients.models.PatientStatus",
        "AppointmentStatusEnum": "scheduling.models.AppointmentStatus",
        "ClosureKindEnum": "settings_app.models.ClosureKind",
        "KindEnum": "audit.serializers.CHATTER_KINDS",
        "AppointmentColorEnum": "settings_app.models.AppointmentColor",
        "WeekdayEnum": "settings_app.models.Weekday",
        "PaymentModeEnum": "billing.models.PaymentMode",
        "InvoiceStatusEnum": "billing.models.InvoiceStatus",
        "DiscountTypeEnum": "billing.models.DiscountType",
        "SexEnum": "patients.models.Sex",
        "CoverageOrganismEnum": "patients.models.CoverageOrganism",
        "DuplicateMatchEnum": "patients.services.Match.CHOICES",
        "AntecedentTypeEnum": "records.models.AntecedentType",
        "AllergyTypeEnum": "records.models.AllergyType",
        "AllergySeverityEnum": "records.models.AllergySeverity",
        "DocumentTypeEnum": "documents.models.DocumentType",
        "DocumentStatusEnum": "documents.models.DocumentStatus",
        "AttachmentMediaTypeEnum": "documents.models.AttachmentMediaType",
    },
}

# --- Logging (structured JSON logs come with ENF-23) -----------------------------------
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": "INFO"},
}
