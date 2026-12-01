export function useAdminFilters() {
    const route = useRoute()
    const router = useRouter()
    const search = ref(String(route.query.q || ""))
    const page = computed(() => Math.min(1_000_000, Math.max(1, Math.floor(Number(route.query.page)) || 1)))
    let timer: ReturnType<typeof setTimeout> | undefined
    function update(values: Record<string, string | number | undefined>) {
        return router.replace({query: {...route.query, ...values}})
    }
    watch(search, (q) => {
        clearTimeout(timer)
        timer = setTimeout(() => update({q: q || undefined, page: undefined}), 300)
    })
    watch(() => route.query.q, (q) => { search.value = String(q || "") })
    onBeforeUnmount(() => clearTimeout(timer))
    const query = computed(() => ({q: String(route.query.q || ""), page: page.value, pageSize: 20}))
    return {search, page, query, update}
}
