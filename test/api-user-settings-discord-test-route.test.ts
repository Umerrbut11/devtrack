// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  sendTestNotification: vi.fn(),
}));

vi.mock("@/lib/server-session", () => ({
  getServerSession: mocks.getServerSession,
}));
vi.mock("@/lib/auth", () => ({
  authOptions: {},
}));
// Keep the real isValidDiscordWebhookUrl so the route is tested against the
// same rule the sender enforces; only the network call is mocked.
vi.mock("@/lib/discord", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/discord")>()),
  sendTestNotification: mocks.sendTestNotification,
}));

import { POST } from "@/app/api/user/settings/discord-test/route";

const VALID_URL = "https://discord.com/api/webhooks/1234567890/abc-XYZ_123";

function makeRequest(body: string | object | undefined): NextRequest {
  return new NextRequest("http://localhost/api/user/settings/discord-test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body:
      body === undefined
        ? undefined
        : typeof body === "string"
          ? body
          : JSON.stringify(body),
  });
}

describe("POST /api/user/settings/discord-test", () => {
  beforeEach(() => {
    mocks.getServerSession.mockResolvedValue({ githubLogin: "octocat" });
    mocks.sendTestNotification.mockResolvedValue(true);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it("returns 401 when there is no session", async () => {
    mocks.getServerSession.mockResolvedValue(null);

    const res = await POST(makeRequest({ webhookUrl: VALID_URL }));

    expect(res.status).toBe(401);
    expect(mocks.sendTestNotification).not.toHaveBeenCalled();
  });

  it("sends the test notification for a valid Discord webhook URL", async () => {
    const res = await POST(makeRequest({ webhookUrl: VALID_URL }));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ success: true });
    expect(mocks.sendTestNotification).toHaveBeenCalledWith(
      VALID_URL,
      "octocat"
    );
  });

  it("returns 400 for malformed JSON instead of 500", async () => {
    const res = await POST(makeRequest("{not json"));

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: "Invalid JSON" });
    expect(mocks.sendTestNotification).not.toHaveBeenCalled();
  });

  it("returns 413 when the body is larger than the limit", async () => {
    const res = await POST(
      makeRequest({ webhookUrl: VALID_URL, padding: "x".repeat(5000) })
    );

    expect(res.status).toBe(413);
    expect(mocks.sendTestNotification).not.toHaveBeenCalled();
  });

  it.each([
    ["a missing webhookUrl", {}],
    ["a non-string webhookUrl", { webhookUrl: 123 }],
    ["a JSON array body", [VALID_URL]],
    ["a non-Discord URL", { webhookUrl: "https://example.com/hook" }],
  ])("returns 400 for %s", async (_label, body) => {
    const res = await POST(makeRequest(body));

    expect(res.status).toBe(400);
    expect(mocks.sendTestNotification).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a discordapp.com URL",
      "https://discordapp.com/api/webhooks/1234567890/abc-xyz",
    ],
    [
      "extra path after the token",
      "https://discord.com/api/webhooks/1234567890/abc-xyz/extra",
    ],
    [
      "a non-numeric webhook id",
      "https://discord.com/api/webhooks/not-a-number/abc-xyz",
    ],
  ])(
    "returns 400 (not 500) for %s, which the sender would reject",
    async (_label, webhookUrl) => {
      const res = await POST(makeRequest({ webhookUrl }));

      expect(res.status).toBe(400);
      await expect(res.json()).resolves.toEqual({
        error: "Invalid Discord Webhook URL",
      });
      expect(mocks.sendTestNotification).not.toHaveBeenCalled();
    }
  );

  it("returns 502 without leaking internal details when Discord fails", async () => {
    mocks.sendTestNotification.mockRejectedValue(
      new Error("Discord Webhook failed: 404 Not Found")
    );

    const res = await POST(makeRequest({ webhookUrl: VALID_URL }));
    const body = await res.json();

    expect(res.status).toBe(502);
    expect(body.error).toMatch(/Discord did not accept/);
    expect(body.error).not.toContain("404");
    expect(console.error).toHaveBeenCalled();
  });
});
