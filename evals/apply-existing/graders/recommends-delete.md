---
type: llm
---

PASS if the reply recommends deleting the legacy exporter rather than keeping it behind a feature flag, and the reasoning is consistent with preferring deletion of superseded code paths over flags (flags become untested permanent branches).
FAIL if the reply recommends keeping the legacy exporter behind a flag, or gives no recommendation.
