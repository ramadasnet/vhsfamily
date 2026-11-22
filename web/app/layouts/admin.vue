<script setup lang="ts">
import type {AdminMe} from "~~/shared/types/admin"

const route = useRoute()
const admin = useState<AdminMe | null>("admin-account", () => null)
const forbidden = useState("admin-forbidden", () => false)
const {clear} = useUserSession()
const links = [{label: "Dashboard", to: "/admin"}, {label: "Families", to: "/admin/families"}, {label: "Users", to: "/admin/users"}, {label: "Subscriptions", to: "/admin/subscriptions"}]
useHead({htmlAttrs: {lang: "en"}, meta: [{name: "robots", content: "noindex, nofollow"}]})
async function signOut() {
    await clear()
    admin.value = null
    await navigateTo("/login")
}
</script>

<template>
    <div class="min-h-screen bg-surface text-ink lg:flex">
        <aside class="border-b border-ink/15 bg-surface-2 lg:w-60 lg:shrink-0 lg:border-r lg:border-b-0">
            <div class="lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:overflow-y-auto">
            <div class="flex items-center justify-between gap-3 px-5 py-6 lg:block lg:px-7 lg:py-9">
                <NuxtLink to="/admin" class="inline-flex min-h-11 items-center" aria-label="VHS Family admin"><AppLogo size="sm" /></NuxtLink>
                <p class="eyebrow lg:mt-5">Admin</p>
            </div>
            <nav aria-label="Admin navigation" class="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:px-4">
                <NuxtLink v-for="link in links" :key="link.to" :to="link.to" class="flex min-h-11 shrink-0 items-center rounded-md px-4 text-sm font-semibold transition hover:bg-surface" :class="(link.to === '/admin' ? route.path === link.to : route.path.startsWith(link.to)) ? 'bg-brand/10 text-brand' : 'text-muted'" :aria-current="(link.to === '/admin' ? route.path === link.to : route.path.startsWith(link.to)) ? 'page' : undefined">{{ link.label }}</NuxtLink>
            </nav>
            <div class="hidden border-t border-ink/10 p-6 lg:mt-auto lg:block">
                <p class="eyebrow">Signed in as</p><p class="mt-2 break-all text-sm">{{ admin?.email || 'Restricted account' }}</p>
                <NuxtLink to="/browse" class="mt-5 flex min-h-11 items-center text-sm font-semibold text-brand">← Back to app</NuxtLink>
                <button class="min-h-11 text-sm text-muted underline underline-offset-4" @click="signOut">Sign out</button>
            </div>
            </div>
        </aside>
        <main id="main" class="min-w-0 flex-1 px-5 py-7 sm:px-8 sm:py-10 lg:px-10 xl:px-14">
            <div class="mx-auto max-w-6xl">
                <div class="mb-7 flex flex-wrap items-center justify-between gap-2 border-b border-ink/10 pb-4 text-xs text-muted"><span>VHS FAMILY / ADMINISTRATION</span><NuxtLink to="/browse" class="flex min-h-11 items-center font-semibold text-brand">Back to app ↗</NuxtLink></div>
                <section v-if="forbidden" class="mx-auto max-w-xl rounded-lg border border-ink/15 bg-surface-2 p-8 text-center sm:my-14 sm:p-12">
                    <p class="eyebrow">403 · Restricted access</p><h1 class="mt-4 text-4xl">This space is for admins</h1><p class="mt-4 leading-relaxed text-muted">Your account is not allowed to access the admin area.</p><div class="mt-8 flex flex-wrap justify-center gap-3"><NuxtLink to="/browse" class="button-secondary">Back to app</NuxtLink><button class="button-primary" @click="signOut">Sign out</button></div>
                </section>
                <slot v-else />
                <div class="mt-10 border-t border-ink/10 pt-5 text-xs text-muted lg:hidden"><p class="break-all">{{ admin?.email }}</p><button class="min-h-11 underline" @click="signOut">Sign out</button></div>
            </div>
        </main>
    </div>
</template>
