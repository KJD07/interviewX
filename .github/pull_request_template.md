## What changed

<!-- What this PR does and why. -->

## How it was tested

<!-- Tests run, pages clicked through, screenshots if the UI changed. -->

## Checklist

- [ ] Model changes ship with their migration (`makemigrations --check` passes).
- [ ] **Product tour updated** (`frontend/src/lib/tours/`, `frontend/src/components/tour/demos.tsx`), or not needed because nothing user-facing changed:
  - New tab, page or feature → added a tour step for it, with an animated demo if a new user would otherwise see an empty page.
  - Steps added to a tour that has already shipped → bumped the tour's `version` and tagged the new steps `since: <new version>`.
  - Changed UI, labels or behaviour → updated the step text and any demo that shows it.
  - Moved, renamed or removed a highlighted element → its `data-tour` anchor still exists, or the step was updated.
