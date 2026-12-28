// Lê na Vercel as variáveis de produção e grava:
//   <pasta>/database-url          conexão direta do banco que está em produção
//   <pasta>/env-production.json   variáveis legíveis + nomes das que não são
//
// Perguntar à Vercel, em vez de guardar a conexão num segredo do GitHub, faz o
// backup acompanhar o banco que o site usa de verdade, mesmo após a rotação de
// credencial ou uma troca de provedor.
//
// Uso: VERCEL_TOKEN=... VERCEL_PROJECT_ID=... VERCEL_TEAM_ID=... \
//      node fetch-vercel-env.mjs <pasta>
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { databaseProvider, toLibpqUrl } from './lib.mjs'

const [outDir] = process.argv.slice(2)
const { VERCEL_TOKEN, VERCEL_PROJECT_ID, VERCEL_TEAM_ID } = process.env
const API = process.env.VERCEL_API ?? 'https://api.vercel.com'

// O log do Actions é público: tudo que é lido vira *** antes de qualquer uso.
function mask(value) {
  if (!process.env.GITHUB_ACTIONS) return
  for (const line of value.split(/\r?\n/)) {
    if (line.trim().length >= 4) console.log(`::add-mask::${line.trim()}`)
  }
}

async function get(path) {
  const response = await fetch(`${API}${path}?teamId=${VERCEL_TEAM_ID}`, {
    headers: { Authorization: `Bearer ${VERCEL_TOKEN}` },
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) throw new Error(`Vercel respondeu ${response.status} em ${path}`)
  return response.json()
}

const base = `/projects/${VERCEL_PROJECT_ID}/env`
const { envs } = await get(`/v10${base}`)
const production = envs.filter((env) => [env.target].flat().includes('production'))

const values = {}
const unreadable = []
for (const env of production) {
  // "sensitive" nunca é devolvida pela Vercel, nem para o dono do projeto.
  const value = env.type === 'sensitive' ? undefined : (await get(`/v1${base}/${env.id}`)).value
  if (value) {
    mask(value)
    values[env.key] = value
  } else {
    unreadable.push(env.key)
  }
}

const connection = values.DIRECT_URL
if (!connection) {
  throw new Error(
    'DIRECT_URL de produção não pôde ser lida na Vercel (ausente ou marcada como "sensitive").'
  )
}
const url = toLibpqUrl(connection)
mask(url)
mask(new URL(url).password)
mask(decodeURIComponent(new URL(url).password))
mask(new URL(url).username)
mask(new URL(url).hostname)

const options = { mode: 0o600 }
writeFileSync(join(outDir, 'database-url'), url, options)
writeFileSync(
  join(outDir, 'env-production.json'),
  JSON.stringify({ values, unreadable: unreadable.sort() }, null, 2),
  options
)
console.log(
  `Banco de produção: ${databaseProvider(connection)}. ` +
    `Variáveis lidas: ${Object.keys(values).length}; só o nome: ${unreadable.length}.`
)
