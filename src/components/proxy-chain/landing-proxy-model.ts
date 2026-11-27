import type { IVergeLandingProxy_Serialize } from '@/services/bindings'
import type { ProxyViewV1 } from '@/types/proxy-view'
import { parseYamlSafe } from '@/utils/yaml'

export type LandingProxy = IVergeLandingProxy_Serialize

export type LandingPosition = 'last' | 'first' | 'after'

const PARAM_TEMPLATES = {
  socks5: 'server: \nport: \nusername: \npassword: \nudp: true',
  http: 'server: \nport: \nusername: \npassword: ',
  ss: 'server: \nport: \ncipher: aes-128-gcm\npassword: \nudp: true',
  vmess: 'server: \nport: \nuuid: \nalterId: 0\ncipher: auto\nudp: true',
  vless: 'server: \nport: \nuuid: \nnetwork: tcp\ntls: true\nudp: true',
  trojan: 'server: \nport: \npassword: \nsni: \nudp: true',
  hysteria2: 'server: \nport: \npassword: \nsni: ',
  tuic: 'server: \nport: \nuuid: \npassword: \nsni: ',
  anytls: 'server: \nport: \npassword: \nsni: \nudp: true',
  wireguard:
    'server: \nport: \nip: \nprivate-key: \npublic-key: \nmtu: 1408\nudp: true',
  ssh: 'server: \nport: 22\nusername: \npassword: ',
  snell: 'server: \nport: \npsk: \nversion: 3',
} as const

export type LandingProtocol = keyof typeof PARAM_TEMPLATES

export const LANDING_PROTOCOLS = Object.keys(
  PARAM_TEMPLATES,
) as LandingProtocol[]

const TYPE_LINE = /^type[ \t]*:.*$/m

export const landingTemplate = (protocol: string) =>
  `type: ${protocol}\n${PARAM_TEMPLATES[protocol as LandingProtocol] ?? ''}\n`

export const isLandingTemplate = (params: string) =>
  params.trim() === '' ||
  LANDING_PROTOCOLS.some(
    (protocol) => params.trim() === landingTemplate(protocol).trim(),
  )

/** Points the `type` field at `protocol`, keeping every other line as typed. */
export const withLandingType = (params: string, protocol: string) =>
  TYPE_LINE.test(params)
    ? params.replace(TYPE_LINE, `type: ${protocol}`)
    : `type: ${protocol}\n${params}`

export const parseLandingParams = (params: string) => {
  const parsed = parseYamlSafe(params)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return undefined
  }
  const fields = parsed as Record<string, unknown>
  return typeof fields.type === 'string' && fields.type.trim() !== ''
    ? fields
    : undefined
}

export const landingTypeOf = (params: string) => {
  const type = parseLandingParams(params)?.type
  return typeof type === 'string' ? type.trim() : undefined
}

export const landingPositionOf = (item: LandingProxy): LandingPosition =>
  item.position === 'first' || item.position === 'after'
    ? item.position
    : 'last'

export const BUILTIN_OUTBOUNDS = new Set([
  'DIRECT',
  'REJECT',
  'REJECT-DROP',
  'PASS',
  'PASS-RULE',
  'COMPATIBLE',
  'GLOBAL',
])

export interface LandingOutbounds {
  groups: string[]
  nodes: string[]
}

/** Profile outbounds that can carry a landing proxy, without the landing proxies themselves. */
export const selectLandingOutbounds = (
  view: ProxyViewV1 | null | undefined,
  landingNames: ReadonlySet<string>,
): LandingOutbounds => {
  if (!view) return { groups: [], nodes: [] }
  const usable = (name: string) =>
    !BUILTIN_OUTBOUNDS.has(name) && !landingNames.has(name)
  const groups = view.groups.map(({ name }) => name).filter(usable)
  const nodes = [
    ...new Set(Object.values(view.records).map(({ name }) => name)),
  ].filter(usable)
  return { groups, nodes }
}
