// Harvest dates are calendar dates (YYYY-MM-DD); format them in UTC so the
// day never shifts with the viewer's time zone.
export function formatHarvestDate(isoDate, { weekday = false } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate || "")) return isoDate || "";
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
    ...(weekday ? { weekday: "short" } : {})
  });
}

export function harvestEventLabel(event) {
  const parts = [formatHarvestDate(event.harvest_date, { weekday: true })];
  if (event.harvest_number != null) parts.push(`Harvest ${event.harvest_number}`);
  return `${parts.join(" · ")} (#${event.id})`;
}

export function measurementLabel(key) {
  return key.replace(/_/g, " ").replace(/^\w/, (character) => character.toUpperCase());
}
