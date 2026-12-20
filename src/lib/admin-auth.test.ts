import { describe, expect, it } from "vitest";
import { checkBasic, checkBearer } from "./admin-auth";

const TOKEN = "s3cret-admin-token";
const basic = (user: string, pass: string) => `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;

describe("admin auth", () => {
  it("Basic: any username, password must equal ADMIN_TOKEN", () => {
    expect(checkBasic(basic("desk", TOKEN), TOKEN)).toBe("ok");
    expect(checkBasic(basic("", TOKEN), TOKEN)).toBe("ok");
    expect(checkBasic(basic("desk", "wrong"), TOKEN)).toBe("unauthorized");
    expect(checkBasic(basic("desk", `${TOKEN}x`), TOKEN)).toBe("unauthorized");
    expect(checkBasic(null, TOKEN)).toBe("unauthorized");
    expect(checkBasic("Basic !!!", TOKEN)).toBe("unauthorized");
    expect(checkBasic(`Bearer ${TOKEN}`, TOKEN)).toBe("unauthorized");
  });

  it("a password containing ':' still works (only the first ':' splits)", () => {
    expect(checkBasic(basic("desk", "a:b"), "a:b")).toBe("ok");
  });

  it("Bearer", () => {
    expect(checkBearer(`Bearer ${TOKEN}`, TOKEN)).toBe("ok");
    expect(checkBearer("Bearer nope", TOKEN)).toBe("unauthorized");
    expect(checkBearer(basic("x", TOKEN), TOKEN)).toBe("unauthorized");
  });

  it("disabled (not open) when ADMIN_TOKEN is unset", () => {
    expect(checkBasic(basic("desk", ""), undefined)).toBe("disabled");
    expect(checkBearer("Bearer x", undefined)).toBe("disabled");
  });
});
