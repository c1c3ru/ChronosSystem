'use client'

import React, { useState } from 'react'
import { Clock, AlertCircle, CalendarDays, Plus, X } from 'lucide-react'
import {
  calculateExpectedDailyHours,
  getShiftDescription,
  getShiftStartTime,
} from '@/lib/shift-validation'
import { getContractTypeConfig } from '@/lib/contract-types'
import {
  MAX_DAILY_MINUTES,
  MAX_INTERVALS_PER_DAY,
  WEEKDAY_NAMES,
  WEEKDAY_SHORT,
  dayErrorKey,
  dayIntervals,
  describeSchedule,
  formatMinutes,
  intervalMinutes,
  isUniformSchedule,
  scheduleDays,
  scheduleFromIntervals,
  sortSchedule,
  type WeeklySchedule,
} from '@/lib/weekly-schedule'
import { minutesToTime, timeToMinutes } from '@/lib/schedule-status'

type Interval = { start: string; end: string }

type Shift = 'MORNING' | 'AFTERNOON' | 'NIGHT' | 'HYBRID'

export type ShiftFieldValue = string | number | boolean | WeeklySchedule

interface ShiftConfigFormProps {
  shift: Shift
  /** Dias trabalhados e horário de cada dia (segunda = 0 … domingo = 6). */
  weeklySchedule: WeeklySchedule
  allowFlexibleHours: boolean
  contractType?: string
  onChange: (field: string, value: ShiftFieldValue) => void
  errors?: Record<string, string>
  /** Esconde a opção de horas flexíveis (o aluno não pode alterá-la em "Meu perfil"). */
  showFlexibleHours?: boolean
}

const inputBase =
  'w-full py-2 bg-neutral-700 border rounded-lg text-white focus:outline-none focus:ring-2'
const inputClass = (hasError: boolean, compact = false) =>
  `${inputBase} ${compact ? 'px-2' : 'px-4'} ${hasError ? 'border-error focus:ring-error' : 'border-neutral-600 focus:ring-primary'}`

function ErrorText({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p role="alert" className="mt-1 text-xs text-error flex items-center space-x-1">
      <AlertCircle className="h-3 w-3 flex-shrink-0" />
      <span>{message}</span>
    </p>
  )
}

/** Soma das horas do horário informado na semana. */
function scheduledWeeklyHours(schedule: WeeklySchedule): number {
  return schedule.reduce((total, d) => {
    const diff = timeToMinutes(d.end) - timeToMinutes(d.start)
    return total + (diff > 0 ? diff / 60 : 0)
  }, 0)
}

const formatHours = (h: number) => (Number.isInteger(h) ? `${h}h` : `${h.toFixed(1)}h`)

/** Próximo horário sugerido: 1h depois do fim do último, com 1h de duração. */
function suggestNextInterval(intervals: Interval[]): Interval {
  const lastEnd = intervals.length > 0 ? timeToMinutes(intervals[intervals.length - 1].end) : 8 * 60
  const start = Math.min(lastEnd + 60, 22 * 60)
  return { start: minutesToTime(start), end: minutesToTime(Math.min(start + 60, 23 * 60 + 59)) }
}

const ordinal = (i: number) => `${i + 1}º horário`

/**
 * Lista de horários de um dia (ou de todos os dias, no modo "mesmo horário"),
 * com botões para adicionar e remover. O primeiro horário mantém os ids e
 * rótulos de sempre; os seguintes ganham o sufixo "-<índice>".
 */
function IntervalsEditor({
  intervals,
  onChange,
  idStart,
  idEnd,
  labelStart,
  labelEnd,
  hasError,
  compact = false,
}: {
  intervals: Interval[]
  onChange: (next: Interval[]) => void
  idStart: string
  idEnd: string
  labelStart: string
  labelEnd: string
  hasError: boolean
  compact?: boolean
}) {
  const total = intervals.reduce((sum, iv) => sum + intervalMinutes(iv), 0)
  const set = (i: number, field: keyof Interval, value: string) =>
    onChange(intervals.map((iv, j) => (j === i ? { ...iv, [field]: value } : iv)))
  const labelClass = compact
    ? 'block text-xs text-neutral-300 mb-1'
    : 'block text-sm font-medium text-white mb-2'

  return (
    <div className="space-y-3">
      {intervals.map((iv, i) => {
        const suffix = i === 0 ? '' : `-${i}`
        const extra = i === 0 ? '' : ` (${ordinal(i)})`
        return (
          <div key={i} className="flex items-end gap-2">
            <div className="grid flex-1 grid-cols-2 gap-3">
              <div>
                <label htmlFor={`${idStart}${suffix}`} className={labelClass}>
                  {labelStart}
                  {extra}
                </label>
                <input
                  id={`${idStart}${suffix}`}
                  type="time"
                  value={iv.start}
                  onChange={(e) => set(i, 'start', e.target.value)}
                  aria-invalid={hasError}
                  className={inputClass(hasError, compact)}
                />
              </div>
              <div>
                <label htmlFor={`${idEnd}${suffix}`} className={labelClass}>
                  {labelEnd}
                  {extra}
                </label>
                <input
                  id={`${idEnd}${suffix}`}
                  type="time"
                  value={iv.end}
                  onChange={(e) => set(i, 'end', e.target.value)}
                  aria-invalid={hasError}
                  className={inputClass(hasError, compact)}
                />
              </div>
            </div>
            {intervals.length > 1 && (
              <button
                type="button"
                onClick={() => onChange(intervals.filter((_, j) => j !== i))}
                aria-label={`Remover ${ordinal(i)}`}
                className="h-10 w-10 flex-shrink-0 flex items-center justify-center rounded-lg border border-neutral-600 text-neutral-300 hover:text-white focus:outline-none focus:ring-2 focus:ring-primary"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        )
      })}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {intervals.length < MAX_INTERVALS_PER_DAY ? (
          <button
            type="button"
            onClick={() => onChange([...intervals, suggestNextInterval(intervals)])}
            className="inline-flex items-center gap-1 rounded-lg border border-dashed border-neutral-600 px-3 py-2 text-xs font-medium text-primary hover:border-primary focus:outline-none focus:ring-2 focus:ring-primary"
          >
            <Plus className="h-4 w-4" />
            Adicionar outro horário neste dia
          </button>
        ) : (
          <span />
        )}
        <span
          className={`text-xs ${total > MAX_DAILY_MINUTES ? 'text-error' : 'text-neutral-400'}`}
        >
          Total do dia: {formatMinutes(total)} (máx. {formatMinutes(MAX_DAILY_MINUTES)})
        </span>
      </div>
    </div>
  )
}

export function ShiftConfigForm({
  shift,
  weeklySchedule,
  allowFlexibleHours,
  contractType,
  onChange,
  errors = {},
  showFlexibleHours = true,
}: ShiftConfigFormProps) {
  const schedule = sortSchedule(weeklySchedule)
  const [perDay, setPerDay] = useState(() => !isUniformSchedule(schedule))

  const contractConfig = contractType ? getContractTypeConfig(contractType) : null
  const weeklyHours = contractConfig?.weeklyHours || 20
  const days = scheduleDays(schedule)
  const daysCount = days.length
  const expectedDailyHours = calculateExpectedDailyHours(weeklyHours, Math.max(daysCount, 1))
  const plannedHours = scheduledWeeklyHours(schedule)

  const defaults = getShiftStartTime(shift)
  // Horários do primeiro dia: valem para todos no modo "mesmo horário" e são
  // copiados para um dia recém-marcado.
  const sharedIntervals: Interval[] =
    daysCount > 0 ? dayIntervals(schedule, days[0]) : [{ start: defaults.start, end: defaults.end }]

  const emit = (next: WeeklySchedule) => onChange('weeklySchedule', sortSchedule(next))

  const handleShiftChange = (newShift: string) => {
    onChange('shift', newShift)
    const times = getShiftStartTime(newShift as Shift)
    emit(scheduleFromIntervals(days, [{ start: times.start, end: times.end }]))
  }

  const toggleDay = (day: number) => {
    if (days.includes(day)) {
      emit(schedule.filter((d) => d.day !== day))
    } else {
      emit([...schedule, ...scheduleFromIntervals([day], sharedIntervals)])
    }
  }

  const setShared = (intervals: Interval[]) => emit(scheduleFromIntervals(days, intervals))

  const setDay = (day: number, intervals: Interval[]) =>
    emit([...schedule.filter((d) => d.day !== day), ...scheduleFromIntervals([day], intervals)])

  const togglePerDay = (checked: boolean) => {
    setPerDay(checked)
    // Voltando para "mesmo horário": todos os dias assumem os horários do primeiro.
    if (!checked && daysCount > 0) setShared(sharedIntervals)
  }

  // No modo "mesmo horário", qualquer erro de dia aparece sob os campos únicos.
  const firstDayError = days.map((day) => errors[dayErrorKey(day)]).find(Boolean)
  const sharedStartError = errors.shiftStartTime
  const sharedEndError = errors.shiftEndTime || firstDayError

  return (
    <div className="space-y-6 p-6 bg-neutral-800/30 rounded-lg border border-neutral-700">
      <div className="flex items-center space-x-2 mb-4">
        <Clock className="h-5 w-5 text-primary" />
        <h3 className="text-lg font-semibold text-white">Configuração de Turno</h3>
      </div>

      {/* Tipo de Turno */}
      <div>
        <label htmlFor="shift-type" className="block text-sm font-medium text-white mb-2">
          Tipo de Turno
        </label>
        <select
          id="shift-type"
          value={shift}
          onChange={(e) => handleShiftChange(e.target.value)}
          className={inputClass(false)}
        >
          <option value="MORNING">🌅 Período da Manhã (08:00-12:00)</option>
          <option value="AFTERNOON">🌤️ Período da Tarde (13:00-17:00)</option>
          <option value="NIGHT">🌙 Período Noturno (18:00-22:00)</option>
          <option value="HYBRID">🔄 Período Híbrido (08:00-14:00)</option>
        </select>
        <p className="mt-1 text-xs text-neutral-400">{getShiftDescription(shift)}</p>
      </div>

      {/* Dias da semana */}
      <fieldset>
        <legend className="block text-sm font-medium text-white mb-2">
          <CalendarDays className="inline h-4 w-4 mr-1" />
          Dias de estágio
        </legend>
        <div id="shift-days" className="grid grid-cols-7 gap-2" tabIndex={-1}>
          {WEEKDAY_SHORT.map((label, day) => {
            const active = days.includes(day)
            return (
              <button
                key={label}
                type="button"
                onClick={() => toggleDay(day)}
                aria-pressed={active}
                aria-label={WEEKDAY_NAMES[day]}
                className={`h-12 rounded-lg border text-sm font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-primary ${
                  active
                    ? 'bg-primary border-primary text-white'
                    : 'bg-neutral-700 border-neutral-600 text-neutral-400'
                }`}
              >
                {label}
              </button>
            )
          })}
        </div>
        <ErrorText message={errors.weeklySchedule || errors.workingDaysPerWeek} />
        <p className="mt-2 text-xs text-neutral-400">
          Toque nos dias para marcar ou desmarcar. {daysCount} dia(s) por semana
          {daysCount > 0 ? ` · ${describeSchedule(schedule)}` : ''}.
        </p>
      </fieldset>

      {/* Horário igual ou diferente por dia */}
      {daysCount > 0 && (
        <div className="flex items-start space-x-3">
          <input
            type="checkbox"
            id="shift-per-day"
            checked={perDay}
            onChange={(e) => togglePerDay(e.target.checked)}
            className="mt-1 w-4 h-4 rounded border-neutral-600 bg-neutral-700 text-primary focus:ring-2 focus:ring-primary"
          />
          <label htmlFor="shift-per-day" className="text-sm text-white">
            Horário diferente em cada dia
            <span className="block text-xs text-neutral-400">
              Use quando as aulas mudam o horário de um dia para outro. Em qualquer dia você pode
              ter mais de um horário (ex.: 08:00–10:00 e 14:00–17:00), somando até 6h.
            </span>
          </label>
        </div>
      )}

      {daysCount > 0 && !perDay && (
        <div>
          <IntervalsEditor
            intervals={sharedIntervals}
            onChange={setShared}
            idStart="shift-start-time"
            idEnd="shift-end-time"
            labelStart="Horário de Início"
            labelEnd="Horário de Fim"
            hasError={!!(sharedStartError || sharedEndError)}
          />
          <ErrorText message={sharedStartError || sharedEndError} />
        </div>
      )}

      {daysCount > 0 && perDay && (
        <div className="space-y-3">
          {days.map((day) => {
            const error = errors[dayErrorKey(day)]
            return (
              <div
                key={day}
                className={`rounded-lg border p-3 ${error ? 'border-error' : 'border-neutral-700'}`}
              >
                <p className="text-sm font-semibold text-white mb-2">{WEEKDAY_NAMES[day]}</p>
                <IntervalsEditor
                  intervals={dayIntervals(schedule, day)}
                  onChange={(next) => setDay(day, next)}
                  idStart={`shift-start-${day}`}
                  idEnd={`shift-end-${day}`}
                  labelStart="Início"
                  labelEnd="Fim"
                  hasError={!!error}
                  compact
                />
                <ErrorText message={error} />
              </div>
            )
          })}
        </div>
      )}

      {/* Informações de Carga Horária */}
      <div className="p-4 bg-primary/10 border border-primary/30 rounded-lg">
        <p className="text-sm text-white mb-2">
          <span className="font-medium">Carga Horária do contrato:</span> {weeklyHours}h/semana
        </p>
        <p className="text-sm text-white">
          <span className="font-medium">Horas no horário informado:</span>{' '}
          {formatHours(plannedHours)}/semana
        </p>
        {daysCount > 0 && (
          <p className="text-xs text-neutral-300 mt-2">
            Média esperada: {weeklyHours}h ÷ {daysCount} dia(s) = {expectedDailyHours.toFixed(2)}
            h/dia
          </p>
        )}
        {daysCount > 0 && Math.abs(plannedHours - weeklyHours) >= 0.5 && (
          <p className="text-xs text-warning mt-2">
            ⚠️ O horário informado soma {formatHours(plannedHours)} por semana, diferente das{' '}
            {weeklyHours}h do contrato. Confira se está certo.
          </p>
        )}
        {!contractType && (
          <p className="text-xs text-warning mt-2">
            ⚠️ Selecione um tipo de contrato para calcular as horas diárias
          </p>
        )}
      </div>

      {showFlexibleHours && (
        <>
          <div className="flex items-center space-x-3">
            <input
              type="checkbox"
              id="allowFlexibleHours"
              checked={allowFlexibleHours}
              onChange={(e) => onChange('allowFlexibleHours', e.target.checked)}
              className="w-4 h-4 rounded border-neutral-600 bg-neutral-700 text-primary focus:ring-2 focus:ring-primary"
            />
            <label htmlFor="allowFlexibleHours" className="text-sm text-white">
              Permitir horas flexíveis?
            </label>
          </div>
          <p className="text-xs text-neutral-400">
            Se ativado, o sistema será mais flexível com validações de horário de entrada/saída.
          </p>
        </>
      )}

      {/* Informações de Validação */}
      <div className="p-4 bg-info-500/10 border border-info-500/30 rounded-lg">
        <p className="text-xs text-info-300 font-medium mb-2">ℹ️ Validações Aplicadas:</p>
        <ul className="text-xs text-info-300 space-y-1">
          <li>✓ Entrada dentro de ±30min a ±1h do horário (conforme turno)</li>
          <li>✓ Saída dentro de ±15min a ±1h do horário (conforme turno)</li>
          <li>✓ Horário de funcionamento: 08:00 - 22:00</li>
          <li>✓ Intervalo de almoço: 12:00 - 13:00</li>
          <li>✓ Mínimo 1 minuto entre registros</li>
        </ul>
      </div>
    </div>
  )
}
