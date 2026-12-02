import {expect, test} from "bun:test"
import {createD1Rest} from "../../server/utils/d1-rest"
import {createR2Reader} from "../../server/utils/r2-s3"

test("D1 retains array column order, preserves parameters and sends writes as one batch", async () => {
    const calls: unknown[] = []
    const d1 = createD1Rest({accountId: "account", databaseId: "db", token: "d1-token"}, async (url, init) => {
        expect(url).toBe("https://api.cloudflare.com/client/v4/accounts/account/d1/database/db/raw")
        expect(new Headers(init?.headers).get("authorization")).toBe("Bearer d1-token")
        const input = JSON.parse(String(init?.body))
        calls.push(input)
        return input.batch
            ? Response.json({success: true, result: [{success: true}, {success: false}]})
            : Response.json({success: true, result: [{success: true, results: {columns: ["id", "id"], rows: [[1, 2]]}}]})
    })
    const first = {sql: "update a set value = ?", params: ["hello"]}
    const second = {sql: "update b set value = ?", params: [null]}
    expect(await d1.query("select a.id, b.id from a, b limit ?", [1], "get")).toEqual({rows: [1, 2]})
    await expect(
        d1.batch([
            {...first, method: "run"},
            {...second, method: "run"}
        ])
    ).rejects.toThrow("did not complete all statements")
    expect(calls).toEqual([{sql: "select a.id, b.id from a, b limit ?", params: [1]}, {batch: [first, second]}])
})

test("R2 signs HEAD and ranged GET requests and leaves the response body streaming", async () => {
    const requests: Request[] = []
    const reader = createR2Reader(
        {
            endpoint: "https://account.r2.cloudflarestorage.com",
            region: "auto",
            bucket: "private",
            accessKeyId: "access",
            secretAccessKey: "secret"
        },
        async (input) => {
            const request = new Request(input)
            requests.push(request)
            return request.method === "HEAD" ? new Response(null, {headers: {"content-length": "16"}}) : new Response("1234", {status: 206})
        }
    )
    expect((await reader("family/space #.mp4", "HEAD")).headers.get("content-length")).toBe("16")
    const response = await reader("family/space #.mp4", "GET", "bytes=0-3")
    expect(response.status).toBe(206)
    expect(response.bodyUsed).toBe(false)
    expect(await response.text()).toBe("1234")
    expect(requests.map((request) => request.url)).toEqual(Array(2).fill("https://account.r2.cloudflarestorage.com/private/family/space%20%23.mp4"))
    expect(requests[1]?.headers.get("range")).toBe("bytes=0-3")
    expect(requests[1]?.headers.get("authorization")).toContain("Credential=access/")
})
