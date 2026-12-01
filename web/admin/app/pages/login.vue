<script setup lang="ts">
import AppLogo from "~~/app/components/AppLogo.vue"

const route = useRoute()
const error = computed(() => {
    if (route.query.error === "denied") return "This Google account does not have admin access."
    if (route.query.error === "unavailable") return "Admin is temporarily unavailable. Please try again."
    return route.query.error ? "Sign-in did not complete. Please try again." : ""
})
useHead({title: "Sign in · VHS Family Admin"})
</script>

<template>
    <main class="grid min-h-screen place-items-center p-6">
        <section class="w-full max-w-md rounded-lg border border-ink/15 bg-surface-2 p-8">
            <AppLogo size="md" />
            <h1 class="mt-6 text-3xl">Admin sign-in</h1>
            <p class="mt-3 text-muted">Use your authorized VHS Family Google account.</p>
            <p v-if="error" role="alert" class="mt-4 text-sm text-brand">{{ error }}</p>
            <a href="/auth/google" class="button-primary mt-6">Continue with Google</a>
        </section>
    </main>
</template>
