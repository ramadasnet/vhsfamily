import {expect, test} from "bun:test"
import {umamiBeforeSendName, umamiBeforeSendScript} from "../../shared/umami"

type BeforeSend = (type: string, payload: Record<string, unknown>) => Record<string, unknown> | false

const loadBeforeSend = (): BeforeSend => {
    const window: Record<string, unknown> = {location: {origin: "https://vhsfamily.com"}}
    new Function("window", umamiBeforeSendScript)(window)
    return window[umamiBeforeSendName] as BeforeSend
}

test("redacts invite tokens and drops query strings from URLs and referrers", () => {
    const beforeSend = loadBeforeSend()
    expect(beforeSend("event", {url: "https://vhsfamily.com/invite/secret-token?x=1#y", referrer: "/login?redirect=/invite/secret-token", title: "Invite"})).toEqual({
        url: "https://vhsfamily.com/invite/[token]",
        referrer: "/login",
        title: "Invite"
    })
    expect(beforeSend("event", {url: "https://vhsfamily.com/INVITE/secret-token/", referrer: "/Invite/other-token"})).toEqual({
        url: "https://vhsfamily.com/invite/[token]/",
        referrer: "/invite/[token]"
    })
    expect(beforeSend("event", {url: "https://vhsfamily.com/browse", referrer: "https://www.google.com/search?q=family"})).toEqual({
        url: "https://vhsfamily.com/browse",
        referrer: "https://www.google.com/search"
    })
    expect(beforeSend("error", {url: "/invite/secret-token", message: "boom"})).toEqual({url: "/invite/[token]", message: "boom"})
})

test("replaces private video and album titles", () => {
    const beforeSend = loadBeforeSend()
    expect(beforeSend("event", {url: "https://vhsfamily.com/watch/abc", title: "Grandma's birthday · VHS Family"}).title).toBe("Video")
    expect(beforeSend("event", {url: "https://vhsfamily.com/albums/abc", title: "Summer 1994 · VHS Family"}).title).toBe("Album")
    expect(beforeSend("event", {url: "https://vhsfamily.com/albums", title: "Albums · VHS Family"}).title).toBe("Albums · VHS Family")
})

test("drops the payload instead of sending it when sanitizing fails", () => {
    const beforeSend = loadBeforeSend()
    expect(beforeSend("event", {url: "http://[invalid"})).toBe(false)
})
