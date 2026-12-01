import {describe, expect, test} from "bun:test"
import {adminServiceAuthorized, isAdminEmail} from "../../server/utils/admin"
import {adminBackendPath} from "../../admin/server/utils/backend"
import {sanitizeAdminRedirect, sanitizeLoginRedirect} from "../../shared/utils/login-redirect"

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
        expect(adminBackendPath("users/b20a-4f2b", "PATCH")).toBe("users/b20a-4f2b")
        expect(adminBackendPath("families/b20a-4f2b", "DELETE")).toBe("families/b20a-4f2b")
        expect(adminBackendPath("stats", "DELETE")).toBeNull()
        expect(adminBackendPath("families", "PATCH")).toBeNull()
        expect(adminBackendPath("users/../other", "GET")).toBeNull()
        expect(adminBackendPath("users/%2e%2e", "GET")).toBeNull()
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
