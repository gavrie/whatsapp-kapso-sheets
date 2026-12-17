// Minimal Google service-account client: signs a JWT with WebCrypto, exchanges
// it for an access token (cached), and makes two Sheets API v4 calls.
// Runs in Cloudflare Workers and Node 22+ (global crypto.subtle, fetch, btoa).

// Errors carry the HTTP status as a number (status) and where it came from
// (source: "token" for signing in, "sheets" for the Sheets API), never the
// response body, which could echo data.
function httpError(message, status, source) {
  return Object.assign(new Error(`${message}: HTTP ${status}`), { status, source });
}

const SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";
const REFRESH_MARGIN_MS = 60_000;

function b64url(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlJson(obj) {
  return b64url(new TextEncoder().encode(JSON.stringify(obj)));
}

function pemToDer(pem) {
  const body = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  return Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
}

export function createGoogle({ serviceAccountKey, fetch, now = Date.now }) {
  const key = JSON.parse(serviceAccountKey);
  let cryptoKey = null;
  let token = null;
  let tokenExpiresAt = 0;

  async function signingKey() {
    cryptoKey ??= await crypto.subtle.importKey(
      "pkcs8",
      pemToDer(key.private_key),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"],
    );
    return cryptoKey;
  }

  async function fetchToken() {
    const iat = Math.floor(now() / 1000);
    const signingInput = `${b64urlJson({ alg: "RS256", typ: "JWT" })}.${b64urlJson({
      iss: key.client_email,
      scope: SCOPE,
      aud: key.token_uri,
      iat,
      exp: iat + 3600,
    })}`;
    const sig = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      await signingKey(),
      new TextEncoder().encode(signingInput),
    );
    const res = await fetch(key.token_uri, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: `${signingInput}.${b64url(new Uint8Array(sig))}`,
      }).toString(),
    });
    if (!res.ok) throw httpError("Google token request failed", res.status, "token");
    const data = await res.json();
    token = data.access_token;
    tokenExpiresAt = now() + data.expires_in * 1000;
  }

  async function accessToken() {
    if (!token || now() > tokenExpiresAt - REFRESH_MARGIN_MS) await fetchToken();
    return token;
  }

  async function sheets(method, url, body) {
    const init = {
      method,
      headers: { Authorization: `Bearer ${await accessToken()}` },
    };
    if (body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    const res = await fetch(url, init);
    if (!res.ok) throw httpError(`Google Sheets ${method} failed`, res.status, "sheets");
    return res;
  }

  return {
    // options.valueRenderOption (e.g. "UNFORMATTED_VALUE") is passed as a
    // query parameter; without it, Sheets returns formatted strings.
    async getValues(spreadsheetId, range, { valueRenderOption } = {}) {
      const query = valueRenderOption
        ? `?valueRenderOption=${encodeURIComponent(valueRenderOption)}`
        : "";
      const res = await sheets(
        "GET",
        `${SHEETS}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}${query}`,
      );
      return (await res.json()).values ?? [];
    },

    async appendRows(spreadsheetId, range, rows) {
      await sheets(
        "POST",
        `${SHEETS}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=OVERWRITE`,
        { values: rows },
      );
    },

    // Overwrites each range with its values, all in one request.
    async batchUpdateValues(spreadsheetId, data) {
      await sheets("POST", `${SHEETS}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, {
        valueInputOption: "RAW",
        data,
      });
    },
  };
}
