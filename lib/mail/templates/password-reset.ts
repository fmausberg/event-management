import { escapeHtml } from "./footer";

export function passwordResetMail(link: string) {
  const subject = "Passwort zurücksetzen";
  const text = `Für dein Konto wurde ein Passwort-Reset angefordert. Setze dein Passwort hier zurück:\n\n${link}\n\nDer Link ist 60 Minuten gültig und kann einmal verwendet werden. Nur der zuletzt angeforderte Link ist gültig. Dein bisheriges Passwort bleibt bis zum erfolgreichen Reset gültig. Falls du dies nicht angefordert hast, ignoriere diese Nachricht.`;
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#18181b;max-width:600px;margin:auto"><h1>Passwort zurücksetzen</h1><p>Für dein Konto wurde ein Passwort-Reset angefordert.</p><p><a href="${escapeHtml(link)}">Neues Passwort festlegen</a></p><p>Der Link ist 60 Minuten gültig und kann einmal verwendet werden. Nur der zuletzt angeforderte Link ist gültig.</p><p>Dein bisheriges Passwort bleibt bis zum erfolgreichen Reset gültig. Falls du dies nicht angefordert hast, ignoriere diese Nachricht.</p></div>`;
  return { subject, text, html };
}
