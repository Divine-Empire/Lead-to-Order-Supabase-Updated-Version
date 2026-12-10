export const daysHoursMinutesToMinutes = (days: number, hours: number, minutes: number): number => {
  return Math.max(0, Number(days) || 0) * 1440 + Math.max(0, Number(hours) || 0) * 60 + Math.max(0, Number(minutes) || 0);
};

export const minutesToDaysHoursMinutes = (totalMinutes: number): { days: number; hours: number; minutes: number } => {
  const safeMins = Math.max(0, Number(totalMinutes) || 0);
  const days = Math.floor(safeMins / 1440);
  const remMinutes = safeMins % 1440;
  const hours = Math.floor(remMinutes / 60);
  const minutes = remMinutes % 60;
  return { days, hours, minutes };
};

/**
 * Converts total minutes into "HH:MM:SS" format.
 * e.g., 1590 minutes => 26 hours, 30 mins => "26:30:00"
 */
export const minutesToHHMMSS = (totalMinutes: number): string => {
  const safeMins = Math.max(0, Number(totalMinutes) || 0);
  const hours = Math.floor(safeMins / 60);
  const mins = safeMins % 60;

  const hh = String(hours).padStart(2, "0");
  const mm = String(mins).padStart(2, "0");

  return `${hh}:${mm}:00`;
};

/**
 * Converts total minutes into a clean display string.
 * e.g., 1590 minutes => "1 day 2 hrs 30 mins"
 */
export const minutesToDisplayLabel = (totalMinutes: number): string => {
  const safeMins = Math.max(0, Number(totalMinutes) || 0);
  if (safeMins === 0) return "0 mins";

  const days = Math.floor(safeMins / 1440);
  const remMinutes = safeMins % 1440;
  const hours = Math.floor(remMinutes / 60);
  const mins = remMinutes % 60;

  const parts: string[] = [];
  if (days > 0) parts.push(`${days} day${days > 1 ? "s" : ""}`);
  if (hours > 0) parts.push(`${hours} hr${hours > 1 ? "s" : ""}`);
  if (mins > 0 || (days === 0 && hours === 0)) parts.push(`${mins} min${mins > 1 ? "s" : ""}`);

  return parts.join(" ");
};
