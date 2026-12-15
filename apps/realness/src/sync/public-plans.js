/**
 * v5: the plans a signed-out reader may open, from the network org's members
 * and from every org. A plan appears only where its own file carries a
 * `commons` grant, so the same access check decides every read.
 */
import { can } from '#root/src/can/index.js'
import { network_people } from './admins.js'
import { read_org_along, text_of } from './orgs.js'
import { plan_summary } from './vault-plans.js'

const PLAN_FILE = /^(?:[^/]+\.md|[^/]+(?:\/[^/]+)*\/index\.md)$/

/**
 * @param {import('./server.js').SyncStorage} storage
 * @param {{ grants: (owner: string) => Promise<{ grants: object[] }> }} rights
 * @returns {Promise<import('./vault-plans.js').PlanSummary[]>}
 */
export const public_plans = async (storage, rights) => {
  const people = (await network_people(storage)).map(person => person.phone)
  const found = await Promise.all(
    people.map(async phone => {
      const folder = `people/${phone}/vault/Projects/`
      const { grants } = await rights.grants(phone)
      const names = Object.keys(await storage.walk(folder)).filter(name =>
        PLAN_FILE.test(name)
      )
      const plans = await Promise.all(
        names.map(async name => {
          const key = `${folder}${name}`
          if (!can(null, 'get', key, grants)) return null
          const page = await storage.get(key)
          if (!page) return null
          const plan = plan_summary(`Projects/${name}`, text_of(page.body))
          return plan && { ...plan, path: key }
        })
      )
      return plans.filter(plan => plan !== null)
    })
  )
  return [...found.flat(), ...(await org_public_plans(storage, rights))]
}

/**
 * @param {import('./server.js').SyncStorage} storage
 * @param {{ grants: (owner: string) => Promise<{ grants: object[] }> }} rights
 * @returns {Promise<import('./vault-plans.js').PlanSummary[]>}
 */
const org_public_plans = async (storage, rights) => {
  const { folders } = await storage.list('orgs/')
  const found = await Promise.all(
    folders.map(async listed => {
      const name = listed.replace(/\/$/, '')
      const folder = `orgs/${name}/Projects/`
      const { grants } = await rights.grants(name)
      const names = Object.keys(await storage.walk(folder)).filter(file =>
        PLAN_FILE.test(file)
      )
      const plans = await Promise.all(
        names.map(async file => {
          const key = `${folder}${file}`
          const org = await read_org_along(storage, key)
          if (!can(null, 'get', key, grants, org)) return null
          const page = await storage.get(key)
          if (!page) return null
          const plan = plan_summary(`Projects/${file}`, text_of(page.body))
          return plan && { ...plan, path: key }
        })
      )
      return plans.filter(plan => plan !== null)
    })
  )
  return found.flat()
}
