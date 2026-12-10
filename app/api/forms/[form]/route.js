import {
  FORMS,
  MAX_BODY_BYTES,
  forwardToZapier,
  hookUrlFor,
  originAllowed,
  validateSubmission,
} from "../../../../lib/zapier-forms.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Lets an allowed cross-origin page (chartnote.com) post JSON and read the reply. */
function corsHeaders(request) {
  const origin = request.headers.get("origin");
  if (!origin || !originAllowed(origin, request.headers.get("host"))) return {};
  return { "Access-Control-Allow-Origin": origin, Vary: "Origin" };
}

function json(request, status, body) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", ...corsHeaders(request) },
  });
}

export async function POST(request, { params }) {
  const { form: formId } = await params;
  if (!Object.prototype.hasOwnProperty.call(FORMS, formId)) {
    return json(request, 404, { ok: false, error: "Unknown form" });
  }

  if (!originAllowed(request.headers.get("origin"), request.headers.get("host"))) {
    return json(request, 403, { ok: false, error: "Forbidden" });
  }

  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > MAX_BODY_BYTES) {
    return json(request, 413, { ok: false, error: "Payload too large" });
  }

  const rawBody = await request.text();
  const result = validateSubmission(formId, rawBody);
  if (result.honeypot) {
    // Pretend success so bots get no signal; nothing is forwarded.
    return json(request, 200, { ok: true });
  }
  if (!result.ok) {
    return json(request, result.status, { ok: false, error: result.error });
  }

  const hookUrl = hookUrlFor(formId);
  if (!hookUrl) {
    console.error(`[forms] ${FORMS[formId].envVar} is not set; dropping ${formId} submission`);
    return json(request, 503, { ok: false, error: "Form is not configured" });
  }

  try {
    const upstream = await forwardToZapier(hookUrl, result.payload);
    if (!upstream.ok) {
      console.error(`[forms] Zapier hook for ${formId} returned ${upstream.status}`);
      return json(request, 502, { ok: false, error: "Upstream error" });
    }
  } catch (err) {
    console.error(`[forms] Zapier hook for ${formId} failed:`, err?.name || err);
    return json(request, 502, { ok: false, error: "Upstream error" });
  }

  return json(request, 200, { ok: true });
}

export function OPTIONS(request) {
  if (!originAllowed(request.headers.get("origin"), request.headers.get("host"))) {
    return new Response(null, { status: 403 });
  }
  return new Response(null, {
    status: 204,
    headers: {
      ...corsHeaders(request),
      "Access-Control-Allow-Methods": "POST",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
    },
  });
}

export function GET(request) {
  return json(request, 405, { ok: false, error: "Method not allowed" });
}
