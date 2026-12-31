<script setup lang="ts">
import type {AlbumHighlightsResponse} from "~~/shared/types"

/** What happens with an album when a film is made in the cloud, and what the member agrees to. */
const props = defineProps<{cloud: AlbumHighlightsResponse["cloud"]}>()
/** Nothing is ticked for the member; choices made earlier are shown as they are. */
const people = defineModel<boolean>("people", {required: true})
const ai = defineModel<boolean>("ai", {required: true})

const steps = computed(() => props.cloud.consent.steps)
const wordsFromAi = computed(() => steps.value.includes("title") || steps.value.includes("caption"))
</script>

<template>
    <div class="space-y-4 text-sm leading-relaxed">
        <p>{{ $t("highlights.consent.intro") }}</p>
        <dl class="space-y-3">
            <div>
                <dt class="font-semibold">{{ $t("highlights.consent.analysisTitle") }}</dt>
                <dd class="text-muted">{{ $t("highlights.consent.analysis") }}</dd>
            </div>
            <div>
                <dt class="font-semibold">{{ $t("highlights.consent.keepTitle") }}</dt>
                <dd class="text-muted">{{ $t("highlights.consent.keep", {count: cloud.limits.draftDays}) }}</dd>
            </div>
            <div>
                <dt class="font-semibold">{{ $t("highlights.consent.withdrawTitle") }}</dt>
                <dd class="text-muted">{{ $t("highlights.consent.withdrawText") }}</dd>
            </div>
        </dl>
        <NuxtLink to="/privacy" target="_blank" class="inline-block font-semibold text-brand underline">{{ $t("highlights.consent.policy") }}</NuxtLink>

        <label class="flex cursor-pointer items-start gap-3 rounded-md border border-ink/15 p-3 has-checked:border-brand">
            <input v-model="people" type="checkbox" class="mt-0.5 size-5 shrink-0 accent-brand">
            <span class="font-semibold">{{ $t("highlights.consent.people") }}</span>
        </label>

        <fieldset v-if="steps.length" class="rounded-md border border-ink/15 p-3">
            <legend class="px-1 font-semibold">{{ $t("highlights.consent.aiTitle") }}</legend>
            <label class="flex cursor-pointer items-start gap-3">
                <input v-model="ai" type="checkbox" class="mt-0.5 size-5 shrink-0 accent-brand" aria-describedby="highlights-ai-details">
                <span class="font-semibold">{{ $t("highlights.consent.aiLabel") }}</span>
            </label>
            <div id="highlights-ai-details" class="mt-2 space-y-2 text-muted">
                <p>{{ $t("highlights.consent.aiUses") }}</p>
                <ul class="list-disc pl-5">
                    <li v-for="step in steps" :key="step">{{ $t(`highlights.consent.aiSteps.${step}`) }}</li>
                </ul>
                <p>{{ $t("highlights.consent.aiStills") }} <template v-if="wordsFromAi">{{ $t("highlights.consent.aiFacts") }}</template></p>
                <p>{{ $t("highlights.consent.aiTraining") }}</p>
            </div>
        </fieldset>
    </div>
</template>
