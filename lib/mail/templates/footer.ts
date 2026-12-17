import { IMPRINT_URL, NO_WITHDRAWAL_TEXT, PRIVACY_URL, TERMS_URL } from "@/lib/legal";

/** Added centrally by sendMail, including for messages redirected in test mode. */
export function mailFooter(recipient: string) {
  const text = `Diese E-Mail ist für ${recipient} bestimmt.\nImpressum: ${IMPRINT_URL}\nDatenschutz: ${PRIVACY_URL}\nAGB: ${TERMS_URL}\n${NO_WITHDRAWAL_TEXT}`;
  const html = `
    <div style="max-width:600px;margin:24px auto 0;font-family:Arial,sans-serif;font-size:11px;line-height:1.5;color:#71717a">
      <p style="margin:0">Diese E-Mail ist für ${escapeHtml(recipient)} bestimmt.</p>
      <p style="margin:4px 0 0">
        <a href="${escapeHtml(IMPRINT_URL)}" style="color:#71717a">Impressum</a> ·
        <a href="${escapeHtml(PRIVACY_URL)}" style="color:#71717a">Datenschutz</a> ·
        <a href="${escapeHtml(TERMS_URL)}" style="color:#71717a">AGB</a>
      </p>
      <p style="margin:4px 0 0">${escapeHtml(NO_WITHDRAWAL_TEXT)}</p>
    </div>
  `;
  return { text, html };
}

export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}
