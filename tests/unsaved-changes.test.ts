// @vitest-environment jsdom
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { UnsavedChangesForm, UnsavedChangesGuard } from "@/components/unsaved-changes";

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function mountEditor() {
  await act(async () => root.render(createElement(StrictMode, null,
    createElement(UnsavedChangesGuard),
    createElement(UnsavedChangesForm, null, createElement("input", { name: "name", defaultValue: "Original" })),
    createElement("a", { href: "/events", onClick: event => event.preventDefault() }, "Veranstaltungen"),
  )));
}

it("blocks the menu link after editing an event series", async () => {
  await mountEditor();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  container.querySelector("input")!.value = "Changed";
  const event = new MouseEvent("click", { bubbles: true, cancelable: true });
  container.querySelector("a")!.dispatchEvent(event);
  expect(confirm).toHaveBeenCalledOnce();
  expect(event.defaultPrevented).toBe(true);
});

it("requests the browser warning when closing a tab with an edited event", async () => {
  await mountEditor();
  container.querySelector("input")!.value = "Changed";
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
});

it("allows an intentional checkout redirect and restores protection after a failed action", async () => {
  const render = (submitting: boolean, saveState: { success?: boolean }) => createElement(StrictMode, null,
    createElement(UnsavedChangesGuard),
    createElement(UnsavedChangesForm, { submitting, saveState }, createElement("input", { name: "quantity", defaultValue: "1" })),
  );
  const initial = {};
  await act(async () => root.render(render(false, initial)));
  container.querySelector("input")!.value = "2";
  const beforeSubmit = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(beforeSubmit);
  expect(beforeSubmit.defaultPrevented).toBe(true);

  await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  const redirect = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(redirect);
  expect(redirect.defaultPrevented).toBe(false);

  await act(async () => root.render(render(true, initial)));
  await act(async () => root.render(render(false, { success: false })));
  const afterFailure = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(afterFailure);
  expect(afterFailure.defaultPrevented).toBe(true);
  expect(container.querySelector("input")!.value).toBe("2");
});

it("keeps regular editors protected when submitting without the navigation opt-in", async () => {
  await mountEditor();
  container.querySelector("input")!.value = "Changed";
  await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
});
