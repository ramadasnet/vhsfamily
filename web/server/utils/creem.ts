import type {Family, User} from "../db/schema"

/**
 * Thin Creem REST client (https://docs.creem.io). No SDK dependency: every
 * call is a plain HTTPS request authenticated with the `x-api-key` header.
 * Test API keys (`creem_test_*`) automatically target the test environment.
 */

interface CreemCheckoutResponse {
    id: string
    checkout_url: string
}

interface CreemPortalResponse {
    customer_portal_link: string
}

export interface CreemSubscription {
    id: string
    status: string
    current_period_end_date?: string | null
    product?: string | {id?: string}
    customer?: string | {id?: string}
    metadata?: Record<string, unknown>
}

interface CreemCreditsAccount {
    id: string
    customer_id: string
    name: string
    unit_label: string
    status: string
}

export interface CreemUsageEvent {
    name: string
    customer_id: string
    event_id: string
    timestamp: string
    properties?: Record<string, unknown>
}

/** Billing is active once the API key and the Premium product are configured. */
export function creemEnabled(): boolean {
    const cfg = publicRuntimeConfig().creem
    return !!(cfg.apiKey && cfg.premiumProductId)
}

function creemBaseUrl(apiKey: string): string {
    return apiKey.startsWith("creem_test_") ? "https://test-api.creem.io" : "https://api.creem.io"
}

/** Authenticated call against the Creem API (JSON, snake_case bodies). */
async function creemFetch<T>(path: string, opts: {method?: string; body?: unknown; query?: Record<string, string>; signal?: AbortSignal} = {}): Promise<T> {
    const apiKey = publicRuntimeConfig().creem.apiKey
    return await $fetch<T>(`${creemBaseUrl(apiKey)}${path}`, {
        method: (opts.method ?? "GET") as "GET",
        headers: {"x-api-key": apiKey},
        body: opts.body as Record<string, unknown>,
        query: opts.query,
        signal: opts.signal,
        retry: opts.signal ? false : undefined
    })
}

/**
 * Creates a hosted Creem checkout for a product (subscription or one-time)
 * and returns the URL to redirect the user to. `request_id` ties the checkout
 * to the family so the webhook can find it again via `metadata`.
 */
export async function createCreemCheckout(input: {productId: string; family: Family; user: User; successUrl: string}): Promise<string> {
    const body: Record<string, unknown> = {
        product_id: input.productId,
        request_id: input.family.id,
        success_url: input.successUrl,
        metadata: {familyId: input.family.id, userId: input.user.id}
    }
    // Creem accepts only one of customer.id / customer.email.
    if (input.family.billingCustomerId) {
        body.customer = {id: input.family.billingCustomerId}
    } else if (input.user.email) {
        body.customer = {email: input.user.email}
    }
    const res = await creemFetch<CreemCheckoutResponse>("/v1/checkouts", {method: "POST", body})
    return res.checkout_url
}

/** Customer portal URL (manage/cancel subscription, invoices, wallet). */
export async function createCreemPortalLink(customerId: string): Promise<string> {
    const res = await creemFetch<CreemPortalResponse>("/v1/customers/billing", {method: "POST", body: {customer_id: customerId}})
    return res.customer_portal_link
}

/** Fresh subscription state; the webhook re-fetches it to survive out-of-order retries. */
export async function getCreemSubscription(id: string, signal?: AbortSignal): Promise<CreemSubscription> {
    return await creemFetch<CreemSubscription>("/v1/subscriptions", {query: {subscription_id: id}, signal})
}

/** Stop renewals before deleting the family's local billing records. */
export async function cancelCreemSubscription(id: string): Promise<void> {
    const signal = AbortSignal.timeout(10_000)
    try {
        const subscription = await getCreemSubscription(id, signal)
        if (subscription.status !== "canceled" && subscription.status !== "expired") {
            await creemFetch(`/v1/subscriptions/${encodeURIComponent(id)}/cancel`, {method: "POST", body: {mode: "immediate"}, signal})
        }
    } catch (error) {
        if ((error as {statusCode?: number}).statusCode !== 404) {
            throw createError({statusCode: 502, statusMessage: "Could not cancel the family subscription", cause: error})
        }
    }
}

/** The family's active credit account matching `creem.creditsAccount`, if any. */
export async function getCreditsAccount(customerId: string): Promise<CreemCreditsAccount | null> {
    const cfg = publicRuntimeConfig().creem
    const res = await creemFetch<{data?: CreemCreditsAccount[]}>("/v1/customer-credits/accounts", {
        query: {customer_id: customerId}
    })
    return res.data?.find((a) => a.status === "active" && a.name === cfg.creditsAccount) ?? null
}

/** Wallet balance in minor units (0 when the family has no credits account). */
export async function getCreditBalance(customerId: string): Promise<number> {
    const account = await getCreditsAccount(customerId)
    if (!account) return 0
    const res = await creemFetch<{balance?: string}>(`/v1/customer-credits/accounts/${account.id}/balance`)
    return Number(res.balance ?? 0)
}

/**
 * Debits `amount` minor units from the family's credit wallet. `reference`
 * doubles as idempotency key so a retry never charges twice. Throws 402
 * `ai_credits_required` when there is no wallet or not enough balance.
 */
export async function debitCredits(customerId: string, amount: number, reference: string): Promise<{accountId: string; transactionId: string}> {
    const account = await getCreditsAccount(customerId)
    if (!account) throw aiCreditsError()
    try {
        const tx = await creemFetch<{id: string}>(`/v1/customer-credits/accounts/${account.id}/debit`, {
            method: "POST",
            body: {amount: String(amount), reference, idempotency_key: reference}
        })
        return {accountId: account.id, transactionId: tx.id}
    } catch (err) {
        // Creem answers 422 (`insufficient_balance`) when the wallet can't cover the debit.
        if ((err as {statusCode?: number}).statusCode === 422) throw aiCreditsError()
        throw err
    }
}

/** Returns a debit transaction (idempotent), e.g. after a failed generation. */
export async function reverseCredits(accountId: string, transactionId: string): Promise<void> {
    await creemFetch(`/v1/customer-credits/accounts/${accountId}/reverse`, {
        method: "POST",
        body: {transaction_id: transactionId}
    })
}

/** Sends usage events for metered billing; Creem accepts at most 100 per call. */
export async function ingestUsageEvents(events: CreemUsageEvent[]): Promise<void> {
    for (let i = 0; i < events.length; i += 100) {
        await creemFetch("/v1/events/ingest", {method: "POST", body: {events: events.slice(i, i + 100)}})
    }
}

/**
 * Verifies `creem-signature`: hex HMAC-SHA256 of the raw request body with the
 * webhook secret. Runs on Workers via Web Crypto; compared in constant time.
 */
export async function verifyCreemSignature(rawBody: string, signature: string | null): Promise<boolean> {
    const secret = publicRuntimeConfig().creem.webhookSecret
    if (!secret || !signature) return false
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), {name: "HMAC", hash: "SHA-256"}, false, ["sign"])
    const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody))
    const expected = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("")
    if (expected.length !== signature.length) return false
    let diff = 0
    for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i)
    return diff === 0
}

function aiCreditsError() {
    return createError({
        statusCode: 402,
        statusMessage: "You have used your free AI creations. Buy AI credits to create more.",
        data: {code: "ai_credits_required"}
    })
}
