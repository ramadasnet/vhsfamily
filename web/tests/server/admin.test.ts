import {describe, expect, test} from "bun:test"
import {isAdminEmail} from "../../server/utils/admin"
import {sanitizeLoginRedirect} from "../../server/utils/login-redirect"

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
