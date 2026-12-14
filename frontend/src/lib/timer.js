export function studyTotals(timer, now) {
  const study = timer.study;
  const elapsed = study?.segmentStartedAt != null && timer.endsAt != null
    ? Math.max(0, Math.min(now, timer.endsAt) - study.segmentStartedAt)
    : 0;
  const focus = timer.phase === "focus_minutes";

  return {
    focusMs: (study?.focusMs ?? 0) + (focus ? elapsed : 0),
    breakMs: (study?.breakMs ?? 0) + (focus ? 0 : elapsed),
  };
}

export function settleStudy(timer, now) {
  if (!timer.study) return null;

  return { ...timer.study, ...studyTotals(timer, now), segmentStartedAt: null };
}
