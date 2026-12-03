import { prisma } from './prisma'
import { emailService } from './email'
import { getNowInFortaleza, startOfDayInFortaleza } from './timezone'
import { sendPushToUser } from './push'
import { minutesOfDay, timeToMinutes, weekdayIndex } from './schedule-status'
import { intervalsForDay } from './weekly-schedule'
import {
  runBatchSequentially,
  type BatchTimeOptions,
  type CronRunSummary,
  type CronFailureDetail,
} from './cron-log'

export type NotificationType = 'ENTRY_REMINDER' | 'EXIT_REMINDER' | 'MISSED_EXIT' | 'MISSED_ENTRY'

interface UserWithAttendance {
  id: string
  name: string | null
  email: string
  shiftStartTime: string
  shiftEndTime: string
  workingDaysPerWeek?: number
  weeklySchedule?: unknown
  attendanceRecords: Array<{ type: string; timestamp: Date }>
  attendanceNotifications: Array<{ type: string; sentAt?: Date }>
}

/**
 * Qual aviso mandar agora, se algum, para um estagiário com os horários de
 * hoje (um ou mais, ex.: 08–10 e 14–17).
 *
 * - Fora do estágio (sem registro ou último registro é SAÍDA): o horário que
 *   ainda espera entrada é o primeiro, a partir do nº de entradas já feitas
 *   hoje, que não terminou; se todos terminaram, o último deles. Lembrete
 *   até 15 min antes do início; "entrada esquecida" a partir de 1 min depois.
 * - Dentro (último registro é ENTRADA): o horário em andamento é o primeiro
 *   que termina depois dessa entrada (ou o último). Lembrete até 15 min antes
 *   do fim; "saída esquecida" depois do fim.
 *
 * Deduplicação: cada tipo vai no máximo uma vez por horário do dia. Um aviso
 * enviado hoje conta para o 1º horário; para o k-ésimo (k ≥ 1), só conta o
 * enviado a partir do fim do horário anterior (ou 15 min antes do início
 * deste, se for mais cedo). Com um só horário, é o comportamento antigo: um
 * aviso de cada tipo por dia.
 *
 * @param nowMin hora atual em minutos do dia (relógio de Fortaleza)
 */
/**
 * `sentAt` é gravado com `now()` do banco (UTC real), não na convenção
 * fake-UTC dos registros de ponto: tira as 3h de Fortaleza antes de ler a hora.
 */
function sentAtMinutes(sentAt: Date | string): number {
  return minutesOfDay(new Date(new Date(sentAt).getTime() - 3 * 60 * 60 * 1000))
}

export function pickAttendanceAlert(
  intervals: { start: string; end: string }[],
  records: Array<{ type: string; timestamp: Date | string }>,
  sentToday: Array<{ type: string; sentAt?: Date | string }>,
  nowMin: number
): { type: NotificationType; interval: { start: string; end: string } } | null {
  intervals = intervals.filter((iv) => iv.start && iv.end)
  if (intervals.length === 0) return null
  const sorted = [...records].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  )
  const last = sorted[sorted.length - 1]
  const lastIdx = intervals.length - 1

  const alreadySent = (type: NotificationType, idx: number) => {
    const since =
      idx === 0
        ? 0
        : Math.min(timeToMinutes(intervals[idx - 1].end), timeToMinutes(intervals[idx].start) - 15)
    return sentToday.some(
      (n) => n.type === type && (n.sentAt === undefined || sentAtMinutes(n.sentAt) >= since)
    )
  }
  const pick = (type: NotificationType, idx: number) =>
    alreadySent(type, idx) ? null : { type, interval: intervals[idx] }

  if (last?.type !== 'ENTRY') {
    const entries = sorted.filter((r) => r.type === 'ENTRY').length
    if (entries > lastIdx) return null // já entrou em todos os horários do dia
    let idx = intervals.findIndex((iv, i) => i >= entries && nowMin < timeToMinutes(iv.end))
    if (idx === -1) idx = lastIdx
    const minsFromStart = nowMin - timeToMinutes(intervals[idx].start)
    if (minsFromStart >= -15 && minsFromStart < 0) return pick('ENTRY_REMINDER', idx)
    if (minsFromStart >= 1) return pick('MISSED_ENTRY', idx)
    return null
  }

  const entryMin = minutesOfDay(last.timestamp)
  let idx = intervals.findIndex((iv) => timeToMinutes(iv.end) > entryMin)
  if (idx === -1) idx = lastIdx
  const minsToEnd = timeToMinutes(intervals[idx].end) - nowMin
  if (minsToEnd <= 15 && minsToEnd > 0) return pick('EXIT_REMINDER', idx)
  if (minsToEnd <= 0) return pick('MISSED_EXIT', idx)
  return null
}

interface NotificationTask {
  intern: UserWithAttendance
  type: NotificationType
}

/**
 * Verifica e notifica funcionários sobre pontos de entrada/saída.
 *
 * Critérios de notificação:
 *  - ENTRY_REMINDER : Faltam até 15 min para o início do turno e não há registro de entrada
 *  - MISSED_ENTRY   : Passou 1 min do início do turno e não há registro de entrada
 *  - EXIT_REMINDER  : Faltam até 15 min para o fim do turno e há ENTRY sem EXIT correspondente
 *  - MISSED_EXIT    : Passou o horário de fim do turno e há ENTRY sem EXIT correspondente
 *
 * Para pegar os estagiários dentro dessas janelas de 15 min, este endpoint
 * precisa ser chamado por um cron externo a cada poucos minutos durante o
 * horário comercial — ver .github/workflows/attendance-reminder-cron.yml.
 *
 * A decisão de "quem precisa de notificação" é toda síncrona (primeira
 * passada, sem I/O); o envio em si roda depois, sequencialmente — um
 * destinatário de cada vez, via runBatchSequentially (ver lib/cron-log.ts) —
 * para evitar EBUSY de contenção de DNS ao abrir várias conexões SMTP em
 * paralelo. Uma falha de e-mail isolada não impede o envio dos demais nem
 * aborta o restante do lote.
 *
 * Como o tempo total cresce com o número de destinatários, o lote roda dentro
 * de um orçamento de tempo (ver CRON_EMAIL_TIME_BUDGET_MS em lib/cron-log.ts):
 * `options.startedAt` deve ser o início da REQUISIÇÃO, para que a consulta ao
 * banco acima também entre na conta. O que não couber no ciclo é reportado
 * como falha (resposta 207) e reenviado na próxima execução do cron, o que é
 * seguro porque AttendanceNotification deduplica o que já foi entregue.
 */
export async function checkAndNotifyAttendance(
  options: BatchTimeOptions = {}
): Promise<CronRunSummary> {
  const now = getNowInFortaleza()

  // Início do dia para filtrar registros de hoje
  const todayStart = startOfDayInFortaleza(now)

  const interns = await prisma.user.findMany({
    where: { role: 'EMPLOYEE', isActive: true },
    select: {
      id: true,
      name: true,
      email: true,
      shiftStartTime: true,
      shiftEndTime: true,
      workingDaysPerWeek: true,
      weeklySchedule: true,
      attendanceRecords: {
        where: { timestamp: { gte: todayStart } },
        orderBy: { timestamp: 'desc' },
        select: { type: true, timestamp: true },
      },
      attendanceNotifications: {
        where: { sentAt: { gte: todayStart } },
        select: { type: true, sentAt: true },
      },
    },
  })

  const tasks: NotificationTask[] = []

  const todayIdx = weekdayIndex(now)
  const nowMin = now.getUTCHours() * 60 + now.getUTCMinutes() // fake-UTC

  for (const row of interns as UserWithAttendance[]) {
    // Horários de hoje (podem variar por dia e ser mais de um); sem estágio hoje, sem aviso.
    const intervals = intervalsForDay(
      {
        shiftStartTime: row.shiftStartTime,
        shiftEndTime: row.shiftEndTime,
        workingDaysPerWeek: row.workingDaysPerWeek ?? 5,
        weeklySchedule: row.weeklySchedule,
      },
      todayIdx
    )
    const alert = pickAttendanceAlert(
      intervals,
      row.attendanceRecords,
      row.attendanceNotifications,
      nowMin
    )
    if (!alert) continue
    tasks.push({
      intern: { ...row, shiftStartTime: alert.interval.start, shiftEndTime: alert.interval.end },
      type: alert.type,
    })
  }

  return runBatchSequentially(
    tasks,
    (task) =>
      sendNotification(
        task.intern,
        task.type,
        task.intern.shiftStartTime,
        task.intern.shiftEndTime
      ),
    (task, reason): CronFailureDetail => ({
      email: task.intern.email,
      message: reason instanceof Error ? reason.message : String(reason),
    }),
    options
  )
}

async function sendNotification(
  user: UserWithAttendance,
  type: NotificationType,
  shiftStartTime: string,
  shiftEndTime: string
): Promise<boolean> {
  const { subject, content, pushPayload } = buildNotificationContent(
    user.name,
    type,
    shiftStartTime,
    shiftEndTime
  )

  const html = `
    <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
      <h2 style="color: #333;">🕐 Chronos System</h2>
      ${content}
      <div style="margin-top: 20px; padding-top: 20px; border-top: 1px solid #eee; font-size: 12px; color: #666;">
        Este é um lembrete automático. Por favor, não responda a este email.
      </div>
    </div>
  `

  const emailDelivered = await emailService.sendAttendanceNotificationEmail(
    user.email,
    subject,
    html
  )

  // Aguarda o push terminar antes de seguir para o próximo destinatário
  // (falha silenciosa se não configurado). Antes rodava em paralelo
  // (`void sendPushToUser(...)`) sem aguardar: como sendPushToUser também
  // faz I/O de rede (consulta ao banco + POST HTTPS por assinatura via
  // web-push), o push de um destinatário ainda em voo colidia com a
  // resolução de DNS do smtp.gmail.com do próximo, recriando o mesmo
  // EBUSY que o envio sequencial de e-mails (ver runBatchSequentially em
  // lib/cron-log.ts) foi feito para evitar.
  await sendPushToUser(user.id, pushPayload)

  if (emailDelivered) {
    const expiresAt = new Date()
    expiresAt.setDate(expiresAt.getDate() + 3)
    await prisma.attendanceNotification.create({
      data: { userId: user.id, type, expiresAt },
    })
  }

  return emailDelivered
}

interface NotificationContent {
  subject: string
  content: string
  pushPayload: import('./push').PushPayload
}

function buildNotificationContent(
  name: string | null,
  type: NotificationType,
  shiftStartTime: string,
  shiftEndTime: string
): NotificationContent {
  const displayName = name ?? 'Funcionário(a)'

  switch (type) {
    case 'ENTRY_REMINDER':
      return {
        subject: '⏰ Lembrete: Seu turno começa em breve',
        content: `
          <p>Olá <strong>${displayName}</strong>,</p>
          <p>Seu turno começa às <strong>${shiftStartTime}</strong>. Lembre-se de registrar sua entrada ao chegar!</p>
          <p style="margin-top: 16px; background-color: #e0f2fe; padding: 12px; border-radius: 6px; border-left: 4px solid #0284c7;">
            <strong>⏰ Ação recomendada:</strong> Acesse o sistema e registre sua entrada no horário correto.
          </p>
        `,
        pushPayload: {
          title: '⏰ Turno começa em breve',
          body: `Seu turno inicia às ${shiftStartTime}. Não esqueça de bater o ponto!`,
          tag: 'entry-reminder',
          url: '/employee',
        },
      }

    case 'MISSED_ENTRY':
      return {
        subject: '⚠️ Alerta: Você esqueceu de registrar sua entrada?',
        content: `
          <p>Olá <strong>${displayName}</strong>,</p>
          <p>Seu turno começou às <strong>${shiftStartTime}</strong> e não detectamos seu registro de entrada.</p>
          <p>Por favor, registre sua entrada o mais breve possível para evitar divergências no seu banco de horas.</p>
          <p style="margin-top: 16px; background-color: #fef3c7; padding: 12px; border-radius: 6px; border-left: 4px solid #f59e0b;">
            <strong>⏰ Ação necessária:</strong> Acesse o sistema e registre sua entrada.
          </p>
        `,
        pushPayload: {
          title: '⚠️ Entrada não registrada',
          body: `Seu turno começou às ${shiftStartTime}. Registre sua entrada agora!`,
          tag: 'missed-entry',
          url: '/employee',
        },
      }

    case 'EXIT_REMINDER':
      return {
        subject: '⏰ Lembrete: Seu expediente termina em breve',
        content: `
          <p>Olá <strong>${displayName}</strong>,</p>
          <p>Seu expediente termina às <strong>${shiftEndTime}</strong>. Não se esqueça de registrar sua saída!</p>
        `,
        pushPayload: {
          title: '⏰ Saída em breve',
          body: `Seu expediente termina às ${shiftEndTime}. Não esqueça de bater o ponto de saída!`,
          tag: 'exit-reminder',
          url: '/employee',
        },
      }

    case 'MISSED_EXIT':
      return {
        subject: '⚠️ Alerta: Você esqueceu de registrar sua saída?',
        content: `
          <p>Olá <strong>${displayName}</strong>,</p>
          <p>Seu expediente terminou às <strong>${shiftEndTime}</strong> e não detectamos seu registro de saída.</p>
          <p>Por favor, registre sua saída o mais breve possível para evitar divergências no seu banco de horas.</p>
          <p style="margin-top: 16px; background-color: #fef3c7; padding: 12px; border-radius: 6px; border-left: 4px solid #f59e0b;">
            <strong>⏰ Ação necessária:</strong> Acesse o sistema e registre sua saída.
          </p>
        `,
        pushPayload: {
          title: '⚠️ Saída não registrada',
          body: `Seu expediente terminou às ${shiftEndTime}. Registre sua saída agora!`,
          tag: 'missed-exit',
          url: '/employee',
        },
      }
  }
}
