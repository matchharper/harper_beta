"""Location texts (JSON list on stdin) to country codes (JSON list on stdout), by the job crawler's own rule.

Run from data_sc/ so that company_roles.country_code and these posts are derived the same way.
"""

import json
import sys

sys.path.insert(0, ".")
from jobpostings.location_normalization import country_code  # noqa: E402

print(json.dumps([country_code(text) for text in json.load(sys.stdin)]))
