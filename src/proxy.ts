import { NextResponse, type NextRequest } from "next/server";
import { checkBasic } from "@/lib/admin-auth";
import { env } from "@/lib/env";

/**
 * /desk and everything under it: HTTP Basic Auth, any username, password = ADMIN_TOKEN.
 * Not real auth (no users, roles or sessions; see README). With ADMIN_TOKEN unset the desk
 * is disabled (503), the same as the admin API.
 */
export function proxy(request: NextRequest) {
  const result = checkBasic(request.headers.get("authorization"), env().ADMIN_TOKEN);
  if (result === "ok") return NextResponse.next();
  if (result === "disabled") {
    return new NextResponse("Front desk disabled: ADMIN_TOKEN is not configured on the server.", { status: 503 });
  }
  return new NextResponse("Authentication required.", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Briefed front desk", charset="UTF-8"' },
  });
}

export const config = { matcher: ["/desk", "/desk/:path*"] };
