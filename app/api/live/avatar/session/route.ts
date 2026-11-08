import { NextResponse } from "next/server";
import { requireUser } from "@/app/api/_lib/auth";

export interface OpenSplineSessionResponse {
  enabled: boolean;
  session?: {
    id: string;
    url: string;
    token: string;
    transport?: "webrtc" | "websocket";
    expires_at?: number;
  };
  fallback?: boolean;
  message?: string;
}

export async function POST(req: Request) {
  const auth = await requireUser(req);
  if ("error" in auth) {
    return auth.error;
  }

  try {
    const body = await req.json().catch(() => ({}));
    const { caseId, personaRoleKey, portraitUrl, mock } = body;

    const serverUrl = process.env.OPENSPLINE_SERVER_URL || process.env.NEXT_PUBLIC_OPENSPLINE_SERVER_URL;
    const apiKey = process.env.OPENSPLINE_API_KEY;
    const isMock = mock === true || process.env.OPENSPLINE_MOCK === "true";

    // If mock mode is explicitly requested for testing UI/controls without a live GPU worker
    if (isMock) {
      return NextResponse.json<OpenSplineSessionResponse>({
        enabled: true,
        session: {
          id: `mock-session-${Date.now()}`,
          url: "wss://mock.openspline.local/ws",
          token: "mock-token",
          transport: "websocket",
          expires_at: Date.now() + 3600 * 1000,
        },
        message: "Mock OpenSpline session active",
      });
    }

    if (!serverUrl) {
      return NextResponse.json<OpenSplineSessionResponse>({
        enabled: false,
        fallback: true,
        message: "OpenSpline server URL not configured. Set OPENSPLINE_SERVER_URL to connect a live avatar worker.",
      });
    }

    // Call external OpenSpline worker or cloud gateway
    const res = await fetch(`${serverUrl.replace(/\/+$/, "")}/v1/sessions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        image_url: portraitUrl,
        metadata: {
          caseId,
          personaRoleKey,
          userId: auth.user.id,
        },
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.warn("[OpenSpline] Failed to create session on worker:", res.status, errText);
      return NextResponse.json<OpenSplineSessionResponse>(
        {
          enabled: false,
          fallback: true,
          message: `Worker returned ${res.status}: ${errText.slice(0, 100)}`,
        },
        { status: 200 } // return 200 with fallback: true so frontend gracefully displays 2D portrait
      );
    }

    const data = await res.json();
    return NextResponse.json<OpenSplineSessionResponse>({
      enabled: true,
      session: {
        id: data.id || data.session_id,
        url: data.url || `${serverUrl}/live`,
        token: data.token || data.ephemeral_token,
        transport: data.transport || "webrtc",
        expires_at: data.expires_at,
      },
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error("[OpenSpline] Session route error:", error);
    return NextResponse.json<OpenSplineSessionResponse>(
      {
        enabled: false,
        fallback: true,
        message: `Failed to connect to OpenSpline: ${msg}`,
      },
      { status: 200 }
    );
  }
}
