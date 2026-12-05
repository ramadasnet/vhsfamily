import {expect, test} from "bun:test"
import {mergeRuntimeConfig} from "../../server/utils/runtime-config-merge"

test("Worker settings keep module runtime config such as public.auth", () => {
    const shared = {loadStrategy: "server-first"}
    const target = {
        public: {auth: shared, siteUrl: "https://build.example", appName: "VHS Family"},
        session: {name: "nuxt-session", password: "", cookie: {sameSite: "lax"}},
        hash: {scrypt: {}}
    }
    mergeRuntimeConfig(target, {
        public: {siteUrl: "https://vhsfamily.com", appName: undefined},
        session: {name: "vhs", password: "x".repeat(32), cookie: {path: "/", httpOnly: true, sameSite: undefined}},
        adminEmails: "a@example.com"
    })
    expect(target).toEqual({
        public: {auth: {loadStrategy: "server-first"}, siteUrl: "https://vhsfamily.com", appName: "VHS Family"},
        session: {name: "vhs", password: "x".repeat(32), cookie: {sameSite: "lax", path: "/", httpOnly: true}},
        hash: {scrypt: {}},
        adminEmails: "a@example.com"
    } as typeof target)
    expect(target.public.auth).toBe(shared)
})

test("non-object settings replace the existing value", () => {
    const target: Record<string, unknown> = {creem: {apiKey: "old"}, list: [1]}
    mergeRuntimeConfig(target, {creem: "disabled", list: [2]})
    expect(target).toEqual({creem: "disabled", list: [2]})
})
