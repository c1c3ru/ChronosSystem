// Comandos usados pelos scripts de backup:
//   check.mjs restore  <antes.json> <depois.json> <restaurado.json>
//   check.mjs manifest <database-url> <restaurado.json> <saida.json>
//   check.mjs loss     <manifesto-anterior.json> <manifesto-atual.json>
//   check.mjs distinct <manifesto.json> <conexão do espelho>
//   check.mjs expired  (tags em stdin, uma por linha)
import { readFileSync, writeFileSync } from 'node:fs'
import { databaseProvider, findDataLoss, findRestoreMismatch, selectExpired } from './lib.mjs'

const [command, ...args] = process.argv.slice(2)
const json = (path) => JSON.parse(readFileSync(path, 'utf8'))

function report(lines) {
  if (lines.length === 0) return
  console.log(lines.join('\n'))
  process.exitCode = 1
}

switch (command) {
  case 'restore':
    report(findRestoreMismatch(...args.map(json)))
    break
  case 'manifest':
    writeFileSync(
      args[2],
      JSON.stringify(
        {
          createdAt: new Date().toISOString(),
          commit: process.env.GITHUB_SHA ?? null,
          provider: databaseProvider(readFileSync(args[0], 'utf8')),
          counts: json(args[1]),
        },
        null,
        2
      )
    )
    break
  case 'loss':
    report(findDataLoss(json(args[0]), json(args[1])))
    break
  case 'distinct':
    if (json(args[0]).provider === databaseProvider(args[1])) {
      report(['::error::O espelho está no mesmo provedor da produção. Nada foi alterado.'])
    }
    break
  case 'expired':
    console.log(selectExpired(readFileSync(0, 'utf8').split(/\s+/)).join('\n'))
    break
  default:
    console.error('Comando desconhecido. Use restore, manifest, loss, distinct ou expired.')
    process.exitCode = 2
}
