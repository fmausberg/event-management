import { expect, it } from "vitest";
import { trainerBatchConfirmationMessage, trainerConfirmationMessage } from "@/lib/mail/templates/trainer-confirmation";

const event = {
  name: "Workshop", company: "Company", venue: "Location",
  beginsAt: new Date("2030-01-01T10:00:00Z"), endsAt: new Date("2030-01-01T12:00:00Z"),
};
const url = "https://events.example/login?returnTo=%2Faccount%2Feventmanagement";

it.each([
  ["single", () => trainerConfirmationMessage(event, "Ada", url)],
  ["batch", () => trainerBatchConfirmationMessage([event, { ...event, name: "Workshop 2" }], "Ada", url)],
] as const)("explains registration and individual approval in a %s request", (_kind, createMessage) => {
  const message = createMessage();
  for (const body of [message.text, message.html]) {
    expect(body).toContain("registriere dich mit genau dieser Adresse");
    expect(body).toContain("Falls dein Konto noch nicht verifiziert ist");
    expect(body).toContain("Jeder zugeordnete Trainer muss seine eigene Zusage erteilen.");
    expect(body).toContain(url);
  }
});
