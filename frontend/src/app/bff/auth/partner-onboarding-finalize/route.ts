import { NextRequest, NextResponse } from "next/server";
import { forwardJson } from "../../_lib/upstream";
import { setAuthCookies } from "../../_lib/cookies";

interface FinalizeResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: { id: string; email: string; role: string };
  partner: {
    id: string;
    partnerCode: string;
    businessName: string;
    onboardingStep: string;
    tier: string;
  };
  generatedPassword?: string;
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const { status, json } = await forwardJson<FinalizeResponse>(
    "POST",
    "/partner-onboarding/finalize",
    { body },
  );
  if (!json.success || !json.data) {
    return NextResponse.json(json, { status });
  }
  // Tokens go into httpOnly cookies; only safe fields are returned to the SPA.
  const { accessToken: _a, refreshToken: _r, ...safe } = json.data;
  const res = NextResponse.json({
    success: true,
    data: safe,
    error: null,
  });
  setAuthCookies(res, json.data);
  return res;
}
