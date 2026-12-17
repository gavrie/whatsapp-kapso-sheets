import { normalizePhone } from "./phone.js";

export const LOGGED_EVENTS = new Set(["whatsapp.message.received", "whatsapp.message.sent"]);

const RAW_LIMIT = 50000;

// kapso.direction when present; otherwise the delivery's event name (from the
// X-Webhook-Event header; the body itself carries no event name).
function isOutbound(event, eventName) {
  const direction = event?.message?.kapso?.direction;
  if (direction) return direction === "outbound";
  return eventName === "whatsapp.message.sent";
}

// Normalized phone of the customer/friend, or null when unknown (e.g. a
// sender who only exposes a username).
export function otherParty(event, eventName) {
  const message = event?.message ?? {};
  const fallback = isOutbound(event, eventName) ? message.to : message.from;
  return normalizePhone(event?.conversation?.phone_number) ?? normalizePhone(fallback);
}

// Sheets date serial (days since 1899-12-30) of the wall-clock time in timeZone.
export function toSheetsDateTime(epochSeconds, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(new Date(epochSeconds * 1000));
  const p = Object.fromEntries(parts.map(({ type, value }) => [type, Number(value)]));
  const ms = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return ms / 86400000 + 25569;
}

function messageText(message) {
  if (message.type === "location" && message.location) {
    const { name, address, latitude, longitude } = message.location;
    const coords =
      latitude !== undefined && longitude !== undefined ? `${latitude},${longitude}` : "";
    return [name, address, coords].filter(Boolean).join(", ");
  }
  return (
    message.kapso?.content ||
    message.text?.body ||
    message[message.type]?.caption ||
    ""
  );
}

// Epoch seconds of the message. A missing or non-numeric timestamp would
// make toSheetsDateTime throw (and Kapso retry forever), so use now instead.
function sentAt(message) {
  const seconds = Number(message.timestamp);
  return Number.isFinite(seconds) ? seconds : Date.now() / 1000;
}

// The 12 cells A-L of a Messages row.
export function eventToRow(event, timeZone, eventName) {
  const message = event?.message ?? {};
  const conversation = event?.conversation ?? {};
  const phone = otherParty(event, eventName);
  return [
    toSheetsDateTime(sentAt(message), timeZone),
    isOutbound(event, eventName) ? "out" : "in",
    phone ? `+${phone}` : "",
    conversation.contact_name ?? "",
    message.type ?? "",
    messageText(message),
    message.kapso?.media_url ?? "",
    message.id ?? "",
    message.context?.id ?? "",
    conversation.id ?? "",
    message.kapso?.origin ?? "",
    JSON.stringify(event).slice(0, RAW_LIMIT),
  ];
}
