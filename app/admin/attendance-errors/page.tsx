'use client'

import { useSession } from 'next-auth/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Home,
  Lightbulb,
  LogOut,
  MapPin,
  RefreshCw,
  Smartphone,
  Users,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Loading } from '@/components/ui/Loading'
import { handleCompleteLogout } from '@/lib/logout'
import { CATEGORY_INFO, type AttendanceErrorCategory } from '@/lib/attendance-errors'
import {
  DEFAULT_PERIOD_DAYS,
  PERIOD_OPTIONS,
  type ErrorDashboard,
  type RecentError,
} from '@/lib/attendance-error-summary'

type DashboardResponse = ErrorDashboard & { truncated: boolean }

/** Ocorrências recentes mostradas por vez. */
const RECENT_PAGE = 20

const PERIOD_LABELS: Record<number, string> = {
  1: 'Últimas 24 h',
  7: '7 dias',
  30: '30 dias',
  90: '90 dias',
}

/** As ocorrências guardam o instante UTC real; mostramos no relógio de Fortaleza. */
function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('pt-BR', {
    timeZone: 'America/Fortaleza',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatDay(key: string): string {
  const [, m, d] = key.split('-')
  return `${d}/${m}`
}

function CategoryBadge({ category }: { category: AttendanceErrorCategory }) {
  const info = CATEGORY_INFO[category]
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2 py-[2px] text-[11px] font-medium whitespace-nowrap"
      style={{ backgroundColor: `${info.color}26`, color: info.color }}
    >
      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: info.color }} />
      {info.label}
    </span>
  )
}

function RecentItem({ item }: { item: RecentError }) {
  const [open, setOpen] = useState(false)
  return (
    <li className="border-b border-neutral-700/40 last:border-0 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <CategoryBadge category={item.category} />
            <span className="text-sm font-semibold text-white">{item.label}</span>
          </div>
          <p className="text-sm text-neutral-300 break-words">{item.message}</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 text-xs text-neutral-400">
            <span className="flex items-center gap-1">
              <Users className="h-3 w-3" />
              {item.student ? item.student.name : 'Sem login'}
            </span>
            <span className="flex items-center gap-1">
              <Smartphone className="h-3 w-3" />
              {item.device}
            </span>
            {item.machineName && (
              <span className="flex items-center gap-1">
                <MapPin className="h-3 w-3" />
                {item.machineName}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <time className="text-xs text-neutral-400 tabular-nums" dateTime={item.createdAt}>
            {formatDateTime(item.createdAt)}
          </time>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="text-neutral-400 hover:text-white p-1 rounded"
            aria-expanded={open}
            aria-label={open ? 'Ocultar detalhes' : 'Ver detalhes'}
          >
            {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
        </div>
      </div>
      {open && (
        <dl className="mt-2 grid gap-1 rounded-lg bg-neutral-950/60 p-3 text-xs text-neutral-300 sm:grid-cols-2">
          <div>
            <dt className="text-neutral-500">Código</dt>
            <dd className="font-mono">{item.code}</dd>
          </div>
          <div>
            <dt className="text-neutral-500">Origem</dt>
            <dd>{item.source === 'CLIENT' ? 'Celular do aluno' : 'Servidor'}</dd>
          </div>
          {item.student && (
            <div>
              <dt className="text-neutral-500">Aluno</dt>
              <dd className="break-all">
                {item.student.email}
                {item.student.registrationNumber ? ` · ${item.student.registrationNumber}` : ''}
              </dd>
            </div>
          )}
          {item.httpStatus && (
            <div>
              <dt className="text-neutral-500">HTTP</dt>
              <dd>{item.httpStatus}</dd>
            </div>
          )}
          {item.details && (
            <div className="sm:col-span-2">
              <dt className="text-neutral-500">Detalhe técnico</dt>
              <dd className="font-mono break-all">{item.details}</dd>
            </div>
          )}
        </dl>
      )}
    </li>
  )
}

export default function AttendanceErrorsPage() {
  const { data: session, status } = useSession()
  const [days, setDays] = useState<number>(DEFAULT_PERIOD_DAYS)
  const [category, setCategory] = useState<AttendanceErrorCategory | null>(null)
  const [code, setCode] = useState<string | null>(null)
  const [data, setData] = useState<DashboardResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [fetching, setFetching] = useState(false)
  const [firstLoad, setFirstLoad] = useState(true)
  const [recentShown, setRecentShown] = useState(RECENT_PAGE)
  const requestId = useRef(0)

  const load = useCallback(async () => {
    const params = new URLSearchParams({ days: String(days) })
    if (category) params.set('category', category)
    if (code) params.set('code', code)
    const id = ++requestId.current
    setFetching(true)
    try {
      const res = await fetch(`/api/admin/attendance-errors?${params}`)
      const body = await res.json().catch(() => null)
      if (id !== requestId.current) return
      if (!res.ok || !body) {
        setError(body?.error ?? 'Não foi possível carregar os erros.')
        return
      }
      setError(null)
      setData(body)
      setRecentShown(RECENT_PAGE)
    } catch {
      if (id === requestId.current)
        setError('Não foi possível carregar os erros. Verifique a conexão.')
    } finally {
      if (id === requestId.current) {
        setFetching(false)
        setFirstLoad(false)
      }
    }
  }, [days, category, code])

  useEffect(() => {
    if (session) load()
  }, [session, load])

  const toggleCategory = (c: AttendanceErrorCategory) => {
    setCode(null)
    setCategory((current) => (current === c ? null : c))
  }

  const toggleCode = (c: string) => setCode((current) => (current === c ? null : c))

  if (status === 'loading' || (firstLoad && !error)) {
    return <Loading size="lg" text="Carregando erros de ponto..." />
  }

  const maxDay = Math.max(1, ...(data?.byDay ?? []).map((d) => d.count))
  const hasFilter = category || code

  return (
    <div className="min-h-screen bg-gradient-to-br from-neutral-900 via-neutral-800 to-neutral-900">
      <div className="glass border-b border-neutral-700/50">
        <div className="container mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/admin"
              aria-label="Voltar ao painel"
              className="hover:opacity-80 transition-opacity"
            >
              <Home className="h-5 w-5 text-primary" />
            </Link>
            <div className="h-5 w-[1px] bg-neutral-600" />
            <div className="flex items-center gap-2">
              <div className="bg-error/20 rounded-xl p-[0.375rem]">
                <AlertTriangle className="h-5 w-5 text-error" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-white leading-none">Erros de Ponto</h1>
                <p className="text-neutral-400 text-xs">Falhas dos alunos ao registrar o ponto</p>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => load()}
              aria-label="Atualizar"
              title="Atualizar"
            >
              <RefreshCw className={`h-4 w-4 ${fetching ? 'animate-spin' : ''}`} />
            </Button>
            <Button variant="ghost" size="icon" onClick={handleCompleteLogout} aria-label="Sair">
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>

      <div className="container mx-auto px-4 py-6 space-y-6">
        {/* Período */}
        <div className="flex flex-wrap items-center gap-2">
          {PERIOD_OPTIONS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setDays(p)}
              aria-pressed={days === p}
              className={`rounded-full px-4 py-[0.375rem] text-sm border transition-colors ${
                days === p
                  ? 'bg-primary/20 border-primary text-primary'
                  : 'border-neutral-700 text-neutral-300 hover:border-neutral-500'
              }`}
            >
              {PERIOD_LABELS[p]}
            </button>
          ))}
          {hasFilter && (
            <button
              type="button"
              onClick={() => {
                setCategory(null)
                setCode(null)
              }}
              className="ml-auto flex items-center gap-1 rounded-full px-3 py-[0.375rem] text-sm text-neutral-300 border border-neutral-700 hover:border-neutral-500"
            >
              <X className="h-3 w-3" />
              Limpar filtro
            </button>
          )}
        </div>

        {error && (
          <div className="rounded-xl border border-error/40 bg-error/10 p-4 text-sm text-error">
            {error}
          </div>
        )}

        {data && (
          <>
            {/* Totais */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-neutral-700/40 bg-neutral-900/60 p-4">
                <p className="text-xs text-neutral-400">
                  Ocorrências {hasFilter ? 'no filtro' : 'no período'}
                </p>
                <p className="text-3xl font-bold text-white tabular-nums">{data.total}</p>
              </div>
              <div className="rounded-2xl border border-neutral-700/40 bg-neutral-900/60 p-4">
                <p className="text-xs text-neutral-400">Alunos afetados</p>
                <p className="text-3xl font-bold text-white tabular-nums">{data.students}</p>
              </div>
            </div>

            {/* Categorias */}
            <section>
              <h2 className="text-sm font-semibold text-neutral-300 mb-2">Por categoria</h2>
              <div className="grid gap-3 grid-cols-2 md:grid-cols-4 xl:grid-cols-7">
                {data.byCategory.map((c) => {
                  const selected = category === c.category
                  return (
                    <button
                      key={c.category}
                      type="button"
                      onClick={() => toggleCategory(c.category)}
                      aria-pressed={selected}
                      title={c.description}
                      className={`text-left rounded-2xl border p-3 transition-colors bg-neutral-900/60 ${
                        selected
                          ? 'border-white/60'
                          : 'border-neutral-700/40 hover:border-neutral-500'
                      } ${c.count === 0 ? 'opacity-50' : ''}`}
                    >
                      <span className="flex items-center gap-2 text-xs text-neutral-300">
                        <span
                          className="h-3 w-3 rounded-full"
                          style={{ backgroundColor: c.color }}
                        />
                        {c.label}
                      </span>
                      <span className="block text-2xl font-bold text-white tabular-nums mt-1">
                        {c.count}
                      </span>
                      <span className="block text-[11px] text-neutral-400">
                        {c.students} {c.students === 1 ? 'aluno' : 'alunos'}
                      </span>
                    </button>
                  )
                })}
              </div>
              {category && (
                <p className="text-xs text-neutral-400 mt-2">
                  {CATEGORY_INFO[category].description}
                </p>
              )}
            </section>

            {/* Por dia */}
            {data.byDay.length > 1 && (
              <section className="rounded-2xl border border-neutral-700/40 bg-neutral-900/60 p-4">
                <h2 className="text-sm font-semibold text-neutral-300 mb-3">Por dia</h2>
                <div
                  className="flex items-end gap-[2px] h-24"
                  role="img"
                  aria-label="Ocorrências por dia"
                >
                  {data.byDay.map((d) => (
                    <div
                      key={d.date}
                      className="flex-1 flex flex-col justify-end h-full group relative"
                      title={`${formatDay(d.date)}: ${d.count}`}
                    >
                      <div
                        className="rounded-t bg-error/70 group-hover:bg-error"
                        style={{
                          height: d.count ? `${Math.max(4, (d.count / maxDay) * 100)}%` : '1px',
                        }}
                      />
                    </div>
                  ))}
                </div>
                <div className="flex justify-between text-[10px] text-neutral-500 mt-1">
                  <span>{formatDay(data.byDay[0].date)}</span>
                  <span>{formatDay(data.byDay[data.byDay.length - 1].date)}</span>
                </div>
              </section>
            )}

            {data.total === 0 ? (
              <div className="rounded-2xl border border-neutral-700/40 bg-neutral-900/60 p-8 text-center">
                <p className="text-white font-semibold">Nenhum erro registrado neste período.</p>
                <p className="text-sm text-neutral-400 mt-1">
                  A coleta começou em 09/12/2026. Falhas anteriores não aparecem aqui.
                </p>
              </div>
            ) : (
              <div className="grid gap-6 lg:grid-cols-3">
                {/* Tipos */}
                <section className="lg:col-span-2 rounded-2xl border border-neutral-700/40 bg-neutral-900/60 p-4">
                  <h2 className="text-sm font-semibold text-neutral-300 mb-3">Tipos de erro</h2>
                  <ul className="space-y-2">
                    {data.byType.map((t) => {
                      const selected = code === t.code
                      return (
                        <li key={t.code}>
                          <button
                            type="button"
                            onClick={() => toggleCode(t.code)}
                            aria-pressed={selected}
                            className={`w-full text-left rounded-xl border p-3 transition-colors ${
                              selected
                                ? 'border-white/60 bg-neutral-800'
                                : 'border-neutral-700/40 hover:border-neutral-500'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <CategoryBadge category={t.category} />
                                <span className="text-sm font-semibold text-white">{t.label}</span>
                              </div>
                              <span className="text-lg font-bold text-white tabular-nums">
                                {t.count}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1 text-xs text-neutral-400">
                              <span>
                                {t.students} {t.students === 1 ? 'aluno' : 'alunos'}
                              </span>
                              <span>Último: {formatDateTime(t.lastAt)}</span>
                              {t.topDevice && <span>Mais comum: {t.topDevice}</span>}
                            </div>
                            <p className="flex items-start gap-1 mt-2 text-xs text-neutral-300">
                              <Lightbulb className="h-3 w-3 mt-[2px] flex-shrink-0 text-warning" />
                              {t.hint}
                            </p>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                </section>

                {/* Alunos */}
                <section className="rounded-2xl border border-neutral-700/40 bg-neutral-900/60 p-4">
                  <h2 className="text-sm font-semibold text-neutral-300 mb-3">
                    Alunos com mais erros
                  </h2>
                  {data.topStudents.length === 0 ? (
                    <p className="text-sm text-neutral-400">Nenhum aluno identificado.</p>
                  ) : (
                    <ol className="space-y-2">
                      {data.topStudents.map((s) => (
                        <li
                          key={s.userId}
                          className="flex items-center justify-between gap-2 text-sm"
                        >
                          <div className="min-w-0">
                            <p className="text-white truncate">{s.name}</p>
                            <p className="text-xs text-neutral-400 truncate">{s.topLabel}</p>
                          </div>
                          <span className="text-white font-semibold tabular-nums">{s.count}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
              </div>
            )}

            {data.recent.length > 0 && (
              <section className="rounded-2xl border border-neutral-700/40 bg-neutral-900/60 p-4">
                <h2 className="text-sm font-semibold text-neutral-300 mb-1">
                  Ocorrências recentes
                </h2>
                <p className="text-xs text-neutral-500 mb-2">
                  Até 100 mais recentes{hasFilter ? ' do filtro' : ''}. Toque na seta para ver o
                  detalhe técnico.
                </p>
                <ul>
                  {data.recent.slice(0, recentShown).map((item) => (
                    <RecentItem key={item.id} item={item} />
                  ))}
                </ul>
                {data.recent.length > recentShown && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="mt-2 w-full"
                    onClick={() => setRecentShown((n) => n + RECENT_PAGE)}
                  >
                    Mostrar mais ({data.recent.length - recentShown} restantes)
                  </Button>
                )}
              </section>
            )}

            {data.truncated && (
              <p className="text-xs text-warning">
                Período com muitas ocorrências: só as 10.000 mais recentes foram consideradas.
              </p>
            )}
          </>
        )}
      </div>
    </div>
  )
}
