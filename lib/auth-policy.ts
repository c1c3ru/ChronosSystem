export type Role = 'ADMIN' | 'SUPERVISOR' | 'EMPLOYEE'

const VALID_ROLES: Role[] = ['ADMIN', 'SUPERVISOR', 'EMPLOYEE']

// Rotas públicas com match exato
const PUBLIC_ROUTES = [
  '/',
  '/auth/signin',
  '/auth/recover',
  '/auth/error',
  '/kiosk',
  '/auth/reset-password',
  '/unauthorized',
] as const

// Rotas públicas por prefixo
const PUBLIC_PREFIXES = [
  '/api/auth',
  '/api/health',
  '/api/kiosk',
  '/api/reset-password',
  '/api/notifications/cron',
  '/api/cron',
  '/_next',
  '/favicon.ico',
  '/assets',
  '/images',
] as const

const ADMIN_ONLY_PREFIXES = ['/admin', '/dashboard'] as const
const EMPLOYEE_ONLY_PREFIXES = ['/employee'] as const

const ADMIN_API_PREFIXES = ['/api/users', '/api/machines', '/api/dashboard', '/api/admin'] as const

export function isValidRole(role: unknown): role is Role {
  return typeof role === 'string' && (VALID_ROLES as readonly string[]).includes(role)
}

export function isPublicPath(pathname: string) {
  return (
    (PUBLIC_ROUTES as readonly string[]).includes(pathname) ||
    (PUBLIC_PREFIXES as readonly string[]).some((prefix) => pathname.startsWith(prefix)) ||
    pathname.startsWith('/auth/complete-profile')
  )
}

export function isAdminOnlyPath(pathname: string) {
  return (ADMIN_ONLY_PREFIXES as readonly string[]).some((prefix) => pathname.startsWith(prefix))
}

export function isEmployeeOnlyPath(pathname: string) {
  return (EMPLOYEE_ONLY_PREFIXES as readonly string[]).some((prefix) => pathname.startsWith(prefix))
}

export function isAdminApiPath(pathname: string) {
  return (ADMIN_API_PREFIXES as readonly string[]).some((prefix) => pathname.startsWith(prefix))
}

/**
 * `/api/users/<id do próprio usuário>`: a tela "Meu perfil" do aluno lê e
 * salva os próprios dados por aqui. O restante de `/api/users` continua
 * restrito à administração; a rota ainda confere dono e campos permitidos.
 */
export function isOwnUserApiPath(pathname: string, userId: unknown) {
  return typeof userId === 'string' && userId.length > 0 && pathname === `/api/users/${userId}`
}
