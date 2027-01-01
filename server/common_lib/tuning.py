"""Every value of the hub's code that somebody may want to change: limits, times and sizes.

Change it here and nowhere else (ADR-0059). What differs between installations comes from
the environment (`backend/core/settings.py`, ADR-0010). Limits the event API promises to
its clients stay with the API.
"""

from datetime import timedelta

_MINUTE, _HOUR, _DAY = 60, 3600, 86_400

# Sign-in: how far the clocks of two servers may be apart.
CLOCK_SKEW_SECONDS = 30

# Events. A developer's clock may be a little ahead; a day more would put events in future reports.
CLOCK_AHEAD = timedelta(minutes=10)
LOCK_TIMEOUT_MS = 5000

# Webhooks. One edit of many tickets sends one for each of them; what is refused for now comes
# again for about an hour. A delivery is kept far longer than that, to know it again.
WEBHOOKS_PER_MINUTE = 600
WEBHOOK_KEEP = timedelta(days=30)

# Reports. Spending names this many models; a client could invent more than a report should hold.
TOP_MODELS = 20
DEFAULT_WINDOW_DAYS = 30
# The dashboard refuses a longer window too (`clients/webview-ui/src/hub/answers.ts`).
MAX_WINDOW_DAYS = 366
CONCURRENT_REPORTS = 2
# From the question to the answer, the wait for a free place included. The dashboard gives up
# after `DASHBOARD.answerMs` (packages/config), so this must be shorter.
REPORT_SECONDS = 12
# Projects and models offered as filters, and versions of agents shown.
MAX_CHOICES = 200
MAX_VERSIONS = 100

# The live feed.
FEED_PAGE = 100
FEED_POLL_SECONDS = 1.0
# Shorter than the edge proxy's read timeout (60 s).
FEED_KEEPALIVE_SECONDS = 15.0
FEED_STREAMS_PER_USER = 10

# Logs, traces and metrics.
MAX_FRAMES = 15
EXPORT_TIMEOUT_SECONDS = 5
# From a gate of seconds to a person who answers next week.
STAGE_BUCKETS = (
    *(5, 15, 30),
    *(_MINUTE, 5 * _MINUTE, 15 * _MINUTE, 30 * _MINUTE),
    *(_HOUR, 4 * _HOUR, _DAY, 3 * _DAY, 7 * _DAY),
)
