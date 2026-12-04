import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "@/lib/server-session";
import { authOptions } from "@/lib/auth";
import { isValidDiscordWebhookUrl, sendTestNotification } from "@/lib/discord";
import { readBoundedText, RequestBodyTooLargeError } from "@/lib/request-body";

export const dynamic = "force-dynamic";

// A Discord webhook URL is well under 256 characters; 4 KB leaves room for
// JSON overhead without letting a client send an unbounded body.
const MAX_BODY_BYTES = 4096;

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);

  if (!session?.githubLogin) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let raw: string;
  try {
    raw = await readBoundedText(req, MAX_BODY_BYTES);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return NextResponse.json({ error: "Request too large" }, { status: 413 });
    }
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const webhookUrl =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as { webhookUrl?: unknown }).webhookUrl
      : undefined;

  // Use the same check as sendDiscordWebhook(), so a URL this route accepts
  // is never rejected later as a 500.
  if (!isValidDiscordWebhookUrl(webhookUrl)) {
    return NextResponse.json(
      { error: "Invalid Discord Webhook URL" },
      { status: 400 }
    );
  }

  try {
    await sendTestNotification(webhookUrl, session.githubLogin);
  } catch (error) {
    console.error("Discord test notification error:", error);
    // Discord (or the network) failed, not this server: report a 502 and keep
    // internal error details out of the response.
    return NextResponse.json(
      {
        error:
          "Discord did not accept the test notification. Check that the webhook still exists and try again.",
      },
      { status: 502 }
    );
  }

  return NextResponse.json({ success: true });
}
