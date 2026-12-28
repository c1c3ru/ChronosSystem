// Lê na Vercel as variáveis de produção e grava:
//   <pasta>/database-url          conexão direta do banco que está em produção
//   <pasta>/site-database-url     conexão do site, só se ele grava em OUTRO banco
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
import { databaseProvider, isSameDatabase, toLibpqUrl } from './lib.mjs'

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
const options = { mode: 0o600 }
function saveConnection(file, raw) {
  const url = toLibpqUrl(raw)
  const { username, password, hostname } = new URL(url)
  for (const value of [url, password, decodeURIComponent(password), username, hostname]) mask(value)
  writeFileSync(join(outDir, file), url, options)
}
saveConnection('database-url', connection)

// O site grava pela DATABASE_URL. Se ela aponta para outro banco, é lá que estão
// os pontos novos: esse banco também é copiado, e o workflow alerta.
try {
  if (!isSameDatabase(values.DATABASE_URL ?? '', connection)) {
    saveConnection('site-database-url', values.DATABASE_URL)
    console.log('::warning::DATABASE_URL e DIRECT_URL apontam para bancos diferentes.')
  }
} catch {
  console.log(
    '::warning::Não foi possível conferir se DATABASE_URL e DIRECT_URL são o mesmo banco.'
  )
}
writeFileSync(
  join(outDir, 'env-production.json'),
  JSON.stringify({ values, unreadable: unreadable.sort() }, null, 2),
  options
)
console.log(
  `Banco de produção: ${databaseProvider(connection)}. ` +
    `Variáveis lidas: ${Object.keys(values).length}; só o nome: ${unreadable.length}.`
)
