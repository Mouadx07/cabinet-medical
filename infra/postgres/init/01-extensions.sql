-- Run once by the postgres image on an empty data volume (convenience, T-05).
-- Migration common/0001_postgres_extensions creates the same extensions (D-31).
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
