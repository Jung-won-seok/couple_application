// Keep the value used for a decision separate from its localized label.
export function goalProgress(
  entries: readonly { amount: number }[],
  target: number,
) {
  const cents = entries.reduce(
    (total, entry) => total + Math.round(entry.amount * 100),
    0,
  );
  const goal = Math.round(target * 100);
  const reached = cents >= goal;
  return {
    sum: cents / 100,
    reached,
    difference: Math.abs(cents - goal) / 100,
    percent: reached
      ? 100
      : Math.min(99.9, Math.floor((cents * 1000) / goal) / 10),
  };
}
export function coordinate(raw: string) {
  const trimmed = raw.trim();
  return /^-?\d{1,3}(?:[.,]\d+)?$/.test(trimmed)
    ? Number(trimmed.replace(",", "."))
    : NaN;
}
