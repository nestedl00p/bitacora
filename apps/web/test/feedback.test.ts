import { describe, expect, it } from "vitest";
import { FeedbackInput, feedbackLink } from "../src/lib/feedback";
import { safeNext } from "../src/lib/safe-next";

describe("FeedbackInput", () => {
  it("takes a kind and a message", () => {
    expect(FeedbackInput.parse({ kind: "bug", message: "La foto no sube" })).toMatchObject({ kind: "bug", message: "La foto no sube" });
  });

  it("refuses an empty message, an unknown kind and one that's too long", () => {
    expect(FeedbackInput.safeParse({ kind: "bug" }).success).toBe(false);
    expect(FeedbackInput.safeParse({ kind: "praise", message: "x" }).success).toBe(false);
    expect(FeedbackInput.safeParse({ kind: "idea", message: "x".repeat(4001) }).success).toBe(false);
  });

  it("cuts a long device instead of refusing the feedback", () => {
    const parsed = FeedbackInput.parse({ kind: "other", message: "x", device: "d".repeat(500), app_version: "v".repeat(60) });
    expect(parsed.device).toHaveLength(300);
    expect(parsed.app_version).toHaveLength(40);
  });
});

describe("feedbackLink", () => {
  it("carries what the app knows", () => {
    expect(feedbackLink()).toBe("/comentarios");
    expect(feedbackLink({ version: "1.0.3", screen: "Lectura de horómetro", device: "Pixel 8" })).toBe(
      "/comentarios?version=1.0.3&pantalla=Lectura+de+hor%C3%B3metro&dispositivo=Pixel+8",
    );
  });
});

describe("safeNext", () => {
  it.each([
    ["/comentarios?version=1.0.3", "/comentarios?version=1.0.3"],
    ["/flota/123", "/flota/123"],
    ["//evil.test", null],
    ["/\\evil.test", null],
    ["https://evil.test", null],
    ["comentarios", null],
    ["/login?next=/x", null],
    ["/auth/confirm", null],
    ["", null],
    [undefined, null],
  ] as const)("%s → %s", (next, expected) => {
    expect(safeNext(next)).toBe(expected);
  });
});
