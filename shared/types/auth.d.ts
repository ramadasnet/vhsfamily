import type { FamilyRole } from './index'

declare module '#auth-utils' {
  interface User {
    id: string
    name: string
    email: string | null
    avatarUrl: string | null
    familyId: string
    role: FamilyRole
  }

  interface UserSession {
    loggedInAt?: number
  }

  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface SecureSessionData {}
}

export {}
