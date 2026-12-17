// Normalizes a phone number to digits only, international form without "+"
// (e.g. "972501234567"). Returns null when the input isn't usable.
export function normalizePhone(raw) {
  if (typeof raw !== "string" && typeof raw !== "number") return null;

  let digits = String(raw).replace(/\D/g, "");
  if (digits.startsWith("00")) {
    digits = digits.slice(2);
  } else if (digits.startsWith("0")) {
    digits = "972" + digits.slice(1);
  }

  return digits.length >= 8 ? digits : null;
}
