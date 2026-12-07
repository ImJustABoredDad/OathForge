export type DatabaseRole = 'auth' | 'world' | 'characters'

export interface DatabaseCheck {
  role: DatabaseRole
  name: string
  found: boolean
}

export type ConnectionTestResult =
  { ok: true; serverVersion: string; databases: DatabaseCheck[] } | { ok: false; error: string }
