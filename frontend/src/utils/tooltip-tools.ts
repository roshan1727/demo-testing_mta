export type TooltipValue = string | number | boolean | null | undefined;

function normalizeTooltipValue(value: TooltipValue): string {
  if (value == null) return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value).trim();
}

export function tooltipJoin(...parts: TooltipValue[]): string {
  return parts
    .map((part) => normalizeTooltipValue(part))
    .filter(Boolean)
    .join(" ");
}

export function tooltipText(label: string, description: string, detail?: TooltipValue): string {
  const normalizedDetail = normalizeTooltipValue(detail);
  return normalizedDetail
    ? `${label}: ${description} Current value: ${normalizedDetail}.`
    : `${label}: ${description}`;
}

export function tooltipProps(label: string, description: string, detail?: TooltipValue) {
  const text = tooltipText(label, description, detail);
  return {
    title: text,
    "aria-label": text,
  };
}