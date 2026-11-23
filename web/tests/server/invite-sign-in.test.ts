import {expect, test} from "bun:test"
import {createApp, toWebHandler} from "h3"
import prepareInviteSignIn from "../../server/api/invites/[token]/sign-in.post"

test("invite sign-in rejects requests without an exact same-origin header before setting a cookie", async () => {
    const handleRequest = toWebHandler(createApp().use(prepareInviteSignIn))
    for (const origin of [undefined, "null", "https://other.example", "https://www.vhs.example"]) {
        const response = await handleRequest(new Request("https://vhs.example/api/invites/token/sign-in", {
            method: "POST",
            headers: origin ? {origin} : undefined
        }))
        expect(response.status).toBe(403)
        expect(response.headers.get("set-cookie")).toBeNull()
    }
})
