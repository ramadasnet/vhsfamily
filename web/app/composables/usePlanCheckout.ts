import type { Plan } from '~~/shared/types'

export function usePlanCheckout() {
  const planBusy = ref(false)
  const planMessage = ref<string | null>(null)

  async function changePlan(plan: Plan, onDevChange: () => Promise<void>) {
    planBusy.value = true
    planMessage.value = null
    try {
      const result = await $fetch('/api/family/plan', { method: 'POST', body: { plan } })
      if ('url' in result) window.location.href = result.url
      else if (result.dev) await onDevChange()
    } catch (error) {
      planMessage.value = errorMessage(error)
    } finally {
      planBusy.value = false
    }
  }

  return { planBusy, planMessage, changePlan }
}
