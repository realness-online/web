import { execFileSync as exec_file_sync } from 'node:child_process'
import { ACTOR_HOUR_COST } from '#root/src/proxy/actor-time.js'
import { PERCENT } from '#root/lib/units.js'

const PROJECT = 'realness-online'
const TABLE = `${PROJECT}.billing_export.gcp_billing_export_v1_01D37F_25129A_87149E`
const CORES = 4
const DAYS = 30
const DRIFT = 0.1
const PLACES = 4

const query = `SELECT
  SUM(IF(sku.description LIKE 'N2 Instance Core%', usage.amount_in_pricing_units, 0)) / ${CORES} AS halo_hours,
  SUM(cost) + SUM(IFNULL((SELECT SUM(c.amount) FROM UNNEST(credits) c), 0)) AS net
FROM \`${TABLE}\`
WHERE usage_start_time > TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL ${DAYS} DAY)
  AND service.description = 'Compute Engine'`

const [row] = JSON.parse(
  exec_file_sync(
    'bq',
    [
      'query',
      '--use_legacy_sql=false',
      '--format=json',
      `--project_id=${PROJECT}`,
      query
    ],
    { encoding: 'utf8' }
  )
)
const billed = Number(row.net) / Number(row.halo_hours)
const drift = Math.abs(billed - ACTOR_HOUR_COST) / billed
console.info(
  `billed $${billed.toFixed(PLACES)}/hour over ${DAYS} days; charged at $${ACTOR_HOUR_COST}`
)
if (drift > DRIFT) {
  console.error(`off by ${Math.round(drift * PERCENT)}%: set ACTOR_HOUR_COST`)
  process.exitCode = 1
}
