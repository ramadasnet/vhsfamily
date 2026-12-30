<script setup lang="ts">
import type {AdminMe} from "~~/shared/types/admin"
import AppLogo from "~~/app/components/AppLogo.vue"

const route = useRoute()
const siteUrl = useRuntimeConfig().public.siteUrl
const admin = useState<AdminMe | null>("admin-account", () => null)
const forbidden = useState("admin-forbidden", () => false)
const {clear} = useUserSession()
const links = [{label: "Dashboard", to: "/admin"}, {label: "Families", to: "/admin/families"}, {label: "Users", to: "/admin/users"}, {label: "Subscriptions", to: "/admin/subscriptions"}, {label: "Settings", to: "/admin/settings"}]
const menuOpen = ref(false)
const menu = ref<HTMLDialogElement | null>(null)
const menuButton = ref<HTMLButtonElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
const menuId = useId()
const menuTitleId = useId()
let previousOverflow = ""
let desktop: MediaQueryList | undefined

function openMenu() {
    previousOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    menuOpen.value = true
    menu.value?.showModal()
    closeButton.value?.focus()
}

function closeMenu() {
    if (!menuOpen.value) return
    menu.value?.close()
    menuOpen.value = false
    document.body.style.overflow = previousOverflow
    menuButton.value?.focus({preventScroll: true})
}

function onBreakpointChange() {
    if (desktop?.matches) closeMenu()
}

watch(() => route.fullPath, closeMenu)
onMounted(() => {
    desktop = window.matchMedia("(min-width: 1024px)")
    desktop.addEventListener("change", onBreakpointChange)
})
onBeforeUnmount(() => {
    closeMenu()
    desktop?.removeEventListener("change", onBreakpointChange)
})
useHead({htmlAttrs: {lang: "en"}, meta: [{name: "robots", content: "noindex, nofollow"}]})
async function signOut() {
    closeMenu()
    await clear()
    admin.value = null
    await navigateTo("/login")
}
</script>

<template>
    <div class="min-h-screen bg-surface text-ink lg:flex">
        <header class="flex items-center justify-between gap-3 border-b border-ink/15 bg-surface-2 px-5 py-3 lg:hidden">
            <NuxtLink to="/admin" class="inline-flex min-h-11 items-center" aria-label="VHS Family admin"><AppLogo size="sm" /></NuxtLink>
            <div class="flex items-center gap-3"><span class="eyebrow">Admin</span><button ref="menuButton" type="button" class="flex h-11 w-11 items-center justify-center rounded-md border border-ink/20 text-ink hover:bg-surface" :aria-expanded="menuOpen" :aria-controls="menuId" aria-label="Open admin menu" @click="openMenu"><svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg></button></div>
        </header>
        <Teleport to="body">
            <dialog :id="menuId" ref="menu" :aria-labelledby="menuTitleId" class="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none bg-transparent p-0 text-ink backdrop:bg-ink/50 open:flex open:justify-end" @cancel.prevent="closeMenu" @click.self="closeMenu">
                <div class="flex h-full w-80 max-w-[calc(100%-2rem)] flex-col overflow-y-auto border-l border-ink/15 bg-surface-2 shadow-xl">
                    <div class="flex items-center justify-between gap-3 border-b border-ink/10 px-6 py-4"><h2 :id="menuTitleId" class="text-2xl">Admin menu</h2><button ref="closeButton" type="button" class="flex h-11 w-11 items-center justify-center rounded-md hover:bg-surface" aria-label="Close admin menu" @click="closeMenu"><svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6" /></svg></button></div>
                    <nav aria-label="Mobile admin navigation" class="space-y-2 p-4"><NuxtLink v-for="link in links" :key="link.to" :to="link.to" class="flex min-h-11 items-center rounded-md px-4 text-sm font-semibold hover:bg-surface" :class="(link.to === '/admin' ? route.path === link.to : route.path.startsWith(link.to)) ? 'bg-brand/10 text-brand' : 'text-muted'" :aria-current="(link.to === '/admin' ? route.path === link.to : route.path.startsWith(link.to)) ? 'page' : undefined" @click="closeMenu">{{ link.label }}</NuxtLink></nav>
                    <div class="mt-auto border-t border-ink/10 p-6"><p class="eyebrow">Signed in as</p><p class="mt-2 break-all text-sm">{{ admin?.email || 'Restricted account' }}</p><a :href="siteUrl + '/browse'" class="mt-5 flex min-h-11 items-center text-sm font-semibold text-brand" @click="closeMenu">← Back to app</a><button type="button" class="min-h-11 text-sm text-muted underline underline-offset-4" @click="signOut">Sign out</button></div>
                </div>
            </dialog>
        </Teleport>
        <aside class="hidden border-b border-ink/15 bg-surface-2 lg:block lg:w-60 lg:shrink-0 lg:border-r lg:border-b-0">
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
                <a :href="siteUrl + '/browse'" class="mt-5 flex min-h-11 items-center text-sm font-semibold text-brand">← Back to app</a>
                <button class="min-h-11 text-sm text-muted underline underline-offset-4" @click="signOut">Sign out</button>
            </div>
            </div>
        </aside>
        <main id="main" class="min-w-0 flex-1 px-5 py-7 sm:px-8 sm:py-10 lg:px-10 xl:px-14">
            <div class="mx-auto max-w-6xl">
                <div class="mb-7 flex flex-wrap items-center justify-between gap-2 border-b border-ink/10 pb-4 text-xs text-muted"><span>VHS FAMILY / ADMINISTRATION</span><a :href="siteUrl + '/browse'" class="flex min-h-11 items-center font-semibold text-brand">Back to app ↗</a></div>
                <section v-if="forbidden" class="mx-auto max-w-xl rounded-lg border border-ink/15 bg-surface-2 p-8 text-center sm:my-14 sm:p-12">
                    <p class="eyebrow">403 · Restricted access</p><h1 class="mt-4 text-4xl">This space is for admins</h1><p class="mt-4 leading-relaxed text-muted">Your account is not allowed to access the admin area.</p><div class="mt-8 flex flex-wrap justify-center gap-3"><a :href="siteUrl + '/browse'" class="button-secondary">Back to app</a><button class="button-primary" @click="signOut">Sign out</button></div>
                </section>
                <slot v-else />
                <div class="mt-10 border-t border-ink/10 pt-5 text-xs text-muted lg:hidden"><p class="break-all">{{ admin?.email }}</p><button class="min-h-11 underline" @click="signOut">Sign out</button></div>
            </div>
        </main>
    </div>
</template>
