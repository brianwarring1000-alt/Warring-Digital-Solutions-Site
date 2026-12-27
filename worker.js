/**
 * Cloudflare Worker for warringdigitalsolutions.com
 *
 * - Serves static assets (index.html, showrunner.html, sproutspark.html, logo.png)
 *   via env.ASSETS
 * - Handles POST /api/contact using native Cloudflare Email binding (env.EMAIL)
 *   with optional Resend fallback (env.RESEND_API_KEY)
 */

const DEFAULT_RECIPIENT = "warringdigitalsolutions@gmail.com";
const DEFAULT_FROM_EMAIL = "noreply@warringdigitalsolutions.com";
const DEFAULT_FROM_NAME = "Warring Digital Solutions";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

async function handleContact(request, env) {
  let payload;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ success: false, message: "Invalid request payload." }, 400);
  }

  // Silently swallow bot honeypot submissions
  if (payload._honey && String(payload._honey).trim().length > 0) {
    return jsonResponse({ success: true });
  }

  const name = String(payload.name || "").trim().slice(0, 120);
  const email = String(payload.email || "").trim().slice(0, 180);
  const projectType = String(payload.project_type || "General Inquiry").trim().slice(0, 120);
  const message = String(payload.message || "").trim().slice(0, 5000);

  if (!name || !email || !message) {
    return jsonResponse({ success: false, message: "Please fill out your name, email, and project details." }, 400);
  }
  if (!isValidEmail(email)) {
    return jsonResponse({ success: false, message: "Please enter a valid email address." }, 400);
  }

  const toEmail = (env.CONTACT_TO_EMAIL || DEFAULT_RECIPIENT).trim();
  const fromEmail = (env.CONTACT_FROM_EMAIL || DEFAULT_FROM_EMAIL).trim();
  const subject = `Project Inquiry: ${projectType} — Warring Digital Solutions`;

  const textBody = [
    "New inquiry from warringdigitalsolutions.com",
    "--------------------------------------------",
    `Name: ${name}`,
    `Email: ${email}`,
    `Project Type: ${projectType}`,
    "",
    "Details:",
    message,
  ].join("\n");

  const htmlBody = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:600px;color:#0F172A;line-height:1.6;">
      <h2 style="margin:0 0 14px;color:#0B1120;">New Project Inquiry</h2>
      <table style="width:100%;border-collapse:collapse;margin-bottom:18px;font-size:14px;">
        <tr><td style="padding:8px 10px;border:1px solid #E2E8F0;background:#F8FAFC;font-weight:600;width:130px;">Name</td><td style="padding:8px 10px;border:1px solid #E2E8F0;">${escapeHtml(name)}</td></tr>
        <tr><td style="padding:8px 10px;border:1px solid #E2E8F0;background:#F8FAFC;font-weight:600;">Email</td><td style="padding:8px 10px;border:1px solid #E2E8F0;"><a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a></td></tr>
        <tr><td style="padding:8px 10px;border:1px solid #E2E8F0;background:#F8FAFC;font-weight:600;">Project Type</td><td style="padding:8px 10px;border:1px solid #E2E8F0;">${escapeHtml(projectType)}</td></tr>
      </table>
      <div style="padding:14px 16px;border:1px solid #E2E8F0;border-radius:10px;background:#F8FAFC;white-space:pre-wrap;font-size:14px;">${escapeHtml(message)}</div>
    </div>
  `.trim();

  try {
    if (env.EMAIL && typeof env.EMAIL.send === "function") {
      const result = await env.EMAIL.send({
        to: toEmail,
        from: { email: fromEmail, name: DEFAULT_FROM_NAME },
        replyTo: email,
        subject,
        text: textBody,
        html: htmlBody,
      });
      console.log(JSON.stringify({ event: "contact_sent", provider: "cloudflare_email", projectType, messageId: result?.messageId || null }));
      return jsonResponse({ success: true });
    }

    if (env.RESEND_API_KEY) {
      const resendRes = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: `${DEFAULT_FROM_NAME} <${fromEmail}>`,
          to: [toEmail],
          reply_to: email,
          subject,
          text: textBody,
          html: htmlBody,
        }),
      });
      if (!resendRes.ok) {
        const errText = await resendRes.text().catch(() => "");
        throw new Error(`Resend HTTP ${resendRes.status}: ${errText.slice(0, 200)}`);
      }
      console.log(JSON.stringify({ event: "contact_sent", provider: "resend", projectType }));
      return jsonResponse({ success: true });
    }

    console.error(JSON.stringify({ event: "contact_unconfigured" }));
    return jsonResponse(
      { success: false, message: "Email delivery is not configured yet. Please email warringdigitalsolutions@gmail.com directly." },
      503
    );
  } catch (err) {
    console.error(JSON.stringify({ event: "contact_error", error: String(err?.message || err) }));
    return jsonResponse(
      { success: false, message: "Could not send right now. Please click Copy Email and send directly to warringdigitalsolutions@gmail.com." },
      502
    );
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/contact") {
      if (request.method === "POST") {
        return handleContact(request, env);
      }
      return jsonResponse({ success: false, message: "Method not allowed." }, 405);
    }
    return env.ASSETS.fetch(request);
  },
};
