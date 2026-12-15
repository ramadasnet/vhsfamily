<script setup lang="ts">
const {t} = useI18n()
useSeoMeta({title: () => t("settings.title")})

const {user} = useUserSession()
const {data, error} = await useFetch("/api/family")
const isOwner = computed(() => data.value?.members.some((member) => member.id === user.value?.id && member.role === "owner"))
const hasOtherMembers = computed(() => (data.value?.members.length ?? 0) > 1)
const accountBlocked = computed(() => isOwner.value && hasOtherMembers.value)
const accountDescription = computed(() => !hasOtherMembers.value ? t("settings.lastAccountText") : t("settings.memberAccountText"))

const action = ref<"account" | "family" | null>(null)
const deleteFamilyWithAccount = ref(false)
const confirmation = ref("")
const pending = ref(false)
const deletionError = ref("")
const phrase = computed(() => action.value === "family" ? data.value?.family.name : "DELETE")
const dialogTitle = computed(() => t(action.value === "family" ? "settings.deleteFamily" : "settings.deleteAccount"))

function openDeletion(target: "account" | "family") {
    if (target === "account") deleteFamilyWithAccount.value = !hasOtherMembers.value
    confirmation.value = ""
    deletionError.value = ""
    action.value = target
}

function closeDeletion() {
    if (!pending.value) action.value = null
}

async function remove() {
    if (!action.value || pending.value || confirmation.value !== phrase.value) return
    pending.value = true
    deletionError.value = ""
    try {
        if (action.value === "family") {
            await $fetch("/api/family/delete", {method: "POST", body: {confirmation: confirmation.value}})
        } else {
            await $fetch("/api/me/delete", {method: "POST", body: {confirmation: confirmation.value, deleteFamily: deleteFamilyWithAccount.value}})
        }
    } catch (error) {
        deletionError.value = t((error as {statusCode?: number}).statusCode === 409 ? "settings.membershipChanged" : "settings.deleteFailed")
        pending.value = false
        return
    }
    await navigateTo("/", {external: true})
}
</script>

<template>
    <main class="mx-auto max-w-4xl px-4 pb-20 pt-8 md:px-8">
        <h1 class="text-3xl font-black">{{ $t("settings.title") }}</h1>
        <p v-if="error" class="mt-4 text-sm text-red-800" role="alert">{{ $t("settings.loadFailed") }}</p>

        <section v-if="data" aria-labelledby="danger-zone-title" class="mt-8 rounded-lg border border-red-700/30 bg-surface-2">
            <div class="rounded-t-lg border-b border-red-700/20 bg-red-700/5 px-5 py-4">
                <h2 id="danger-zone-title" class="text-lg font-bold text-red-800">{{ $t("settings.dangerZone") }}</h2>
                <p class="mt-1 text-sm text-muted">{{ $t("settings.permanent") }}</p>
            </div>
            <div class="divide-y divide-ink/10 px-5">
                <div class="flex flex-col items-start gap-4 py-5 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                        <h3 class="font-semibold">{{ $t("settings.deleteAccount") }}</h3>
                        <p id="delete-account-description" class="mt-1 text-sm text-muted">{{ accountBlocked ? $t("settings.ownerBlocked") : accountDescription }}</p>
                    </div>
                    <button type="button" aria-describedby="delete-account-description" class="min-h-11 shrink-0 rounded-sm border border-red-700/40 px-4 py-2 text-sm font-bold text-red-800 hover:bg-red-700/10 disabled:cursor-not-allowed disabled:opacity-50" :disabled="accountBlocked" @click="openDeletion('account')">
                        {{ $t("settings.deleteAccount") }}
                    </button>
                </div>
                <div v-if="isOwner" class="flex flex-col items-start gap-4 py-5 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                        <h3 class="font-semibold">{{ $t("settings.deleteFamily") }}</h3>
                        <p id="delete-family-description" class="mt-1 text-sm text-muted">{{ $t("settings.familyText") }}</p>
                    </div>
                    <button type="button" aria-describedby="delete-family-description" class="min-h-11 shrink-0 rounded-sm border border-red-700/40 px-4 py-2 text-sm font-bold text-red-800 hover:bg-red-700/10" @click="openDeletion('family')">
                        {{ $t("settings.deleteFamily") }}
                    </button>
                </div>
            </div>
        </section>

        <UiModal :open="!!action" :title="dialogTitle" size="sm" @close="closeDeletion">
            <form class="space-y-4" @submit.prevent="remove">
                <p class="text-sm text-muted">{{ $t(action === "family" ? "settings.familyText" : deleteFamilyWithAccount ? "settings.lastAccountText" : "settings.memberAccountText") }}</p>
                <div>
                    <label for="deletion-confirmation" class="block break-words text-sm font-semibold">{{ $t("settings.typeToConfirm", {phrase}) }}</label>
                    <input id="deletion-confirmation" v-model="confirmation" type="text" required autocomplete="off" autocapitalize="off" spellcheck="false" :disabled="pending" class="mt-2 w-full rounded-sm border border-ink/15 bg-surface px-3 py-2 outline-none focus:border-brand" />
                </div>
                <p v-if="deletionError" class="text-sm text-red-800" role="alert">{{ deletionError }}</p>
                <div class="flex flex-wrap justify-end gap-2">
                    <button type="button" class="rounded-sm px-4 py-2 text-sm font-semibold text-muted hover:text-ink disabled:opacity-50" :disabled="pending" @click="closeDeletion">{{ $t("common.cancel") }}</button>
                    <button type="submit" class="rounded-sm bg-red-800 px-4 py-2 text-sm font-bold text-white hover:bg-red-900 disabled:opacity-50" :disabled="pending || confirmation !== phrase">
                        {{ pending ? $t("settings.deleting") : dialogTitle }}
                    </button>
                </div>
            </form>
        </UiModal>
    </main>
</template>
