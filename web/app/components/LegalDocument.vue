<script setup lang="ts">
import {legalLoaders, legalOperator, type LegalDocumentId} from "~~/shared/legal"

const props = defineProps<{document: LegalDocumentId}>()
const {locale, t} = useI18n()
const title = computed(() => t(props.document === "terms" ? "legal.terms" : "legal.privacy"))
const {data, error, refresh} = await useAsyncData(
    () => `legal-${props.document}-${locale.value}`,
    async () => (await legalLoaders[locale.value]())[props.document]
)

useSeoMeta({title: () => title.value, description: () => data.value?.intro})
</script>

<template>
    <article class="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-14" aria-labelledby="legal-title">
        <h1 id="legal-title" class="text-4xl sm:text-6xl">{{ title }}</h1>
        <p v-if="error" class="mt-4 text-muted" role="alert">
            {{ $t("legal.loadFailed") }}
            <button type="button" class="ml-1 min-h-11 font-semibold text-brand underline" @click="refresh()">{{ $t("legal.retry") }}</button>
        </p>
        <div v-else-if="data" class="max-w-3xl">
            <p class="mt-4 text-base leading-relaxed text-muted sm:text-lg">{{ data.intro }}</p>

            <section class="mt-7 rounded-md border border-ink/15 bg-surface-2 p-5" aria-labelledby="legal-operator">
                <h2 id="legal-operator" class="text-2xl">{{ $t(document === "terms" ? "legal.operator" : "legal.controller") }}</h2>
                <dl class="mt-3 grid gap-x-5 gap-y-1 text-sm leading-relaxed sm:grid-cols-[max-content_1fr]">
                    <dt class="font-semibold">{{ $t("legal.companyName") }}</dt>
                    <dd class="mb-2 sm:mb-0">{{ legalOperator.companyName || $t("legal.pending") }}</dd>
                    <dt class="font-semibold">{{ $t("legal.cnpj") }}</dt>
                    <dd class="mb-2 sm:mb-0">{{ legalOperator.cnpj || $t("legal.pending") }}</dd>
                    <dt class="font-semibold">{{ $t("legal.address") }}</dt>
                    <dd class="mb-2 sm:mb-0">{{ legalOperator.address || $t("legal.pending") }}</dd>
                    <dt class="font-semibold">{{ $t("legal.contact") }}</dt>
                    <dd class="wrap-break-word">
                        <a v-if="legalOperator.contactEmail" :href="`mailto:${legalOperator.contactEmail}`" class="text-brand underline">{{ legalOperator.contactEmail }}</a>
                        <template v-else>
                            {{ $t("legal.pending") }} · <NuxtLink to="/help" class="text-brand underline">{{ $t("nav.help") }}</NuxtLink>
                        </template>
                    </dd>
                </dl>
            </section>

            <section v-for="section in data.sections" :key="section.title" class="mt-8">
                <h2 class="text-2xl">{{ section.title }}</h2>
                <p v-for="paragraph in section.paragraphs" :key="paragraph" class="mt-2 text-base leading-relaxed text-muted">{{ paragraph }}</p>
            </section>
        </div>
    </article>
</template>
