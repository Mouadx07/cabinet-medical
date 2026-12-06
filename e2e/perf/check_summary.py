"""`make perf` (T-58): fails when a thresholded k6 metric got no sample.

k6 passes a threshold on an empty metric (no LCP emitted, no navigation measured, no PDF
fetched…): the requirement would then look met without having been measured.
Usage: python check_summary.py docs/reports/perf-k6.json
"""

import json
import sys
from pathlib import Path

# Each one carries a cahier threshold (ENF-11 to ENF-14, ENF-16); see e2e/perf/load.js.
REQUIRED = (
    "http_req_duration{kind:read}",
    "http_req_duration{kind:write}",
    "browser_web_vital_lcp",
    "screen_shown_ms",
    "http_req_duration{kind:pdf}",
)


def unmeasured(metrics: dict[str, dict[str, object]]) -> list[str]:
    """Thresholded metrics absent from the summary or without any sample."""
    missing = [name for name in REQUIRED if name not in metrics]
    for name, metric in metrics.items():
        values = metric.get("values", {})
        if metric.get("thresholds") and isinstance(values, dict) and values.get("count") == 0:
            missing.append(name)
    return missing


def main(path: str) -> int:
    metrics = json.loads(Path(path).read_text(encoding="utf-8"))["metrics"]
    missing = unmeasured(metrics)
    for name in missing:
        print(f"KO  {name} : aucune mesure, le seuil n’a pas été vérifié")
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
