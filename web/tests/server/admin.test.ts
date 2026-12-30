import {describe, expect, mock, spyOn, test} from "bun:test"
import {adminApiEnabled, adminServiceAuthorized, isAdminEmail} from "../../server/utils/admin"
import {adminBackendPath} from "../../admin/server/utils/backend"
import {sanitizeAdminRedirect, sanitizeLoginRedirect} from "../../shared/utils/login-redirect"

// The Nitro runtime entry needs build-time virtual modules; startup validation only needs the config passed in.
mock.module("nitropack/runtime", () => ({useRuntimeConfig: () => ({})}))
const {validatePublicConfig} = await import("../../server/utils/public-config")

describe("admin service boundary", () => {
    const token = "1234567890".repeat(4)

    test("requires the configured service token instead of a user's bearer token", () => {
        expect(adminServiceAuthorized(token, `Bearer ${token}`)).toBe(true)
        expect(adminServiceAuthorized(token, `Bearer ${token.slice(1)}`)).toBe(false)
        expect(adminServiceAuthorized(token, token)).toBe(false)
        expect(adminServiceAuthorized("", "Bearer ")).toBe(false)
    })

    test("only forwards supported paths and methods", () => {
        expect(adminBackendPath("users", "GET")).toBe("users")
        expect(adminBackendPath("settings", "GET")).toBe("settings")
        expect(adminBackendPath("settings", "PATCH")).toBeNull()
        expect(adminBackendPath("settings", "DELETE")).toBeNull()
        expect(adminBackendPath("users/b20a-4f2b", "PATCH")).toBe("users/b20a-4f2b")
        expect(adminBackendPath("families/b20a-4f2b", "DELETE")).toBe("families/b20a-4f2b")
        expect(adminBackendPath("stats", "DELETE")).toBeNull()
        expect(adminBackendPath("families", "PATCH")).toBeNull()
        expect(adminBackendPath("users/../other", "GET")).toBeNull()
        expect(adminBackendPath("users/%2e%2e", "GET")).toBeNull()
    })
})
describe("admin settings stay independent from public startup", () => {
    const token = "1234567890".repeat(4)
    const publicConfig = {
        session: {password: "p".repeat(32)},
        appleBundleId: "",
        googleAudience: "",
        oauth: {
            google: {clientId: "client", clientSecret: "secret"},
            apple: {clientId: "", teamId: "", keyId: "", privateKey: "", redirectURL: ""},
            microsoft: {clientId: "", clientSecret: ""}
        }
    }
    const startup = (adminEmails: string, adminServiceToken: string) => {
        const warn = spyOn(console, "warn").mockImplementation(() => {})
        try {
            validatePublicConfig({...publicConfig, adminEmails, adminServiceToken})
            return warn.mock.calls.map((call) => String(call[0]))
        } finally {
            warn.mockRestore()
        }
    }

    test("half-configured admin starts the public app, disables admin and warns without values", () => {
        for (const [adminEmails, adminServiceToken] of [
            ["admin@example.com", ""],
            ["", token],
            [" , ", token],
            ["admin@example.com", "short-secret-token"]
        ]) {
            const warnings = startup(adminEmails, adminServiceToken)
            expect(warnings).toHaveLength(1)
            expect(warnings[0]).toContain("Admin API disabled")
            expect(warnings[0]).toContain("VHS_admin_emails")
            expect(warnings[0]).not.toContain("admin@example.com")
            expect(warnings[0]).not.toContain("short-secret-token")
            expect(warnings[0]).not.toContain(token)
            expect(adminApiEnabled({adminEmails, adminServiceToken})).toBe(false)
            expect(adminServiceAuthorized(adminServiceToken, `Bearer ${adminServiceToken}`)).toBe(adminServiceToken.length >= 32)
        }
        expect(adminServiceAuthorized("short-secret-token", "Bearer short-secret-token")).toBe(false)
    })

    test("missing admin settings start quietly with admin disabled", () => {
        expect(startup("", "")).toEqual([])
        expect(adminApiEnabled({adminEmails: "", adminServiceToken: ""})).toBe(false)
    })

    test("valid admin settings start quietly with admin enabled", () => {
        expect(startup("admin@example.com", token)).toEqual([])
        expect(adminApiEnabled({adminEmails: "admin@example.com", adminServiceToken: token})).toBe(true)
        expect(adminServiceAuthorized(token, `Bearer ${token}`)).toBe(true)
    })

    test("public settings still fail startup", () => {
        expect(() => validatePublicConfig({...publicConfig, session: {password: "short"}, adminEmails: "", adminServiceToken: ""})).toThrow("VHS_session_password")
    })
})

describe("isAdminEmail", () => {
    test("matches complete emails after trimming and ignoring case", () => {
        expect(isAdminEmail(" Admin@Example.com ", "other@example.com, ADMIN@example.COM, ")).toBe(true)
    })
    test("an empty list grants nobody access", () => {
        for (const email of [null, undefined, "", " ", "admin@example.com"]) {
            expect(isAdminEmail(email, " , , ")).toBe(false)
        }
    })
    test("rejects missing emails, substrings and other addresses", () => {
        expect(isAdminEmail(null, "admin@example.com")).toBe(false)
        expect(isAdminEmail("admin@example.co", "admin@example.com")).toBe(false)
        expect(isAdminEmail("someone@example.com", "admin@example.com")).toBe(false)
    })
})

describe("sanitizeLoginRedirect", () => {
    test("accepts same-site paths including queries and fragments", () => {
        for (const path of ["/", "/admin", "/admin/users?page=2#details"]) expect(sanitizeLoginRedirect(path)).toBe(path)
    })
    test("rejects missing, external and browser-normalized external targets", () => {
        for (const path of [undefined, null, [], "", "admin", "https://evil.com", "//evil.com", "/\\evil.com", "/\n/evil.com", "/\t/evil.com", " /admin"]) {
            expect(sanitizeLoginRedirect(path)).toBeNull()
        }
    })
})

test("admin login preserves bookmarked routes without redirecting outside the admin area", () => {
    const bookmark = "/admin/users/user-1?page=2#details"
    expect(sanitizeAdminRedirect(bookmark)).toBe(bookmark)
    expect(sanitizeAdminRedirect("/admin")).toBe("/admin")
    for (const path of ["/browse", "/admin-other", "/admin/../login", "/admin/%2e%2e/login", "//other.example/admin", "/\\other.example/admin"]) {
        expect(sanitizeAdminRedirect(path)).toBeNull()
    }
})
