import type { FamilyRole } from './index'

declare module '#auth-utils' {
  interface User {
    id: string
    name: string
    email: string | null
    avatarUrl: string | null
    familyId: string
    role: FamilyRole
    locale: string | null
  }

  interface UserSession {
    loggedInAt?: number
  }

  interface SecureSessionData {
    adminIdentity?: {subject: string, email: string}
  }
}

export {}
