import {describe, expect, test} from "bun:test"
import {PREMIUM_PROMO_ENDS_AT, effectivePlan, getPlanLimits} from "../../shared/utils/plans"

const duringPromo = Date.UTC(2027, 2, 1, 23, 59)
const afterPromo = Date.UTC(2027, 2, 2)

describe("premium launch promo", () => {
    test("runs through March 1, 2027 (UTC)", () => {
        expect(PREMIUM_PROMO_ENDS_AT).toBe(afterPromo)
        expect(effectivePlan("free", duringPromo)).toBe("premium")
        expect(effectivePlan("free", afterPromo)).toBe("free")
        expect(effectivePlan("premium", afterPromo)).toBe("premium")
    })

    test("free families get Premium limits while it runs", () => {
        expect(getPlanLimits("free", duringPromo).plan).toBe("premium")
        expect(getPlanLimits("free", afterPromo).plan).toBe("free")
    })
})
