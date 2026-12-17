export * from "../packages/phone-protocol/src/activity.ts";

const TOOLKIT_NAMES: Record<string, string> = {
  GMAIL: "Gmail",
  GITHUB: "GitHub",
  GOOGLESHEETS: "Google Sheets",
  GOOGLECALENDAR: "Google Calendar",
  GOOGLEDRIVE: "Google Drive",
  GOOGLEDOCS: "Google Docs",
  HUBSPOT: "HubSpot",
  LINKEDIN: "LinkedIn",
  YOUTUBE: "YouTube",
  TWITTER: "X",
  WHATSAPP: "WhatsApp",
  ONEDRIVE: "OneDrive",
};

export function humanize(raw: string): string {
  const spaced = raw
    .replace(/_+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return spaced ? spaced[0].toUpperCase() + spaced.slice(1) : raw;
}

export function toolkitName(slug: string): string {
  return TOOLKIT_NAMES[slug] ?? slug[0] + slug.slice(1).toLowerCase();
}
