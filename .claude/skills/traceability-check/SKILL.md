---
name: traceability-check
description: Verify that every numbered decision in docs/PROJECT_BRIEF.md §1–§8 is mapped in docs/traceability.md to an ADR and to implementing code/tests, and that links are not stale. Use at the end of each phase and before phase reports.
---

# Traceability check

1. List every numbered decision in `docs/PROJECT_BRIEF.md` §1–§8 (for example §3.11, §4.6, §5.1).
2. For each row in `docs/traceability.md`, check that:
   - the status is one of `planned (phase N)`, `in progress`, `implemented`, `deviation (ADR-NNNN)`;
   - every linked ADR exists and its status matches;
   - every linked code/test path exists (`Glob`) and, for `implemented`, a test covers it;
   - no row links a path that does not exist yet (planned rows use `—`).
3. Report missing rows, broken links, and rows marked `implemented` without tests.
4. Propose the exact table edits; apply them only when asked.

## Checklist
- [ ] Every numbered brief decision has a row
- [ ] No broken ADR/code links
- [ ] Implemented rows have tests
