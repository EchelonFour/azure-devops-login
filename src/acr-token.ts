import * as core from '@actions/core'

import { getAcrEntraTokenFromAz } from './az-token.js'

export function normalizeAcrRegistry(registry: string): string {
  let normalized = registry
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
    .toLowerCase()

  if (normalized.length === 0) {
    throw new Error(`Invalid ACR registry: "${registry}"`)
  }

  if (!normalized.includes('.')) {
    normalized = `${normalized}.azurecr.io`
  }

  return normalized
}

async function exchangeEntraTokenForAcrToken(loginServer: string, entraToken: string): Promise<string> {
  core.debug(`Exchanging Entra token for ACR refresh token on ${loginServer}`)

  const params = new URLSearchParams({
    grant_type: 'access_token',
    service: loginServer,
    access_token: entraToken,
  })

  const response = await fetch(`https://${loginServer}/oauth2/exchange`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params.toString(),
  })

  if (!response.ok) {
    const errorBody = await response.text()
    throw new Error(
      `Failed to exchange Entra token for ACR token on ${loginServer} (HTTP ${String(response.status)}): ${errorBody}`,
    )
  }

  const result = await response.json()
  if (
    typeof result !== 'object' ||
    result === null ||
    !('refresh_token' in result) ||
    typeof result.refresh_token !== 'string' ||
    result.refresh_token.length === 0
  ) {
    throw new Error(`No refresh_token found in ACR exchange response for ${loginServer}`)
  }

  core.setSecret(result.refresh_token)
  return result.refresh_token
}

export async function loginToAcrRegistries(registries: string[]): Promise<Record<string, string>> {
  if (registries.length === 0) {
    return {}
  }

  const loginServers = [...new Set(registries.map((registry) => normalizeAcrRegistry(registry)))]
  const accessToken = await getAcrEntraTokenFromAz()

  const exchanged = await Promise.all(
    loginServers.map(async (loginServer) => ({
      loginServer,
      acrToken: await exchangeEntraTokenForAcrToken(loginServer, accessToken),
    })),
  )

  const tokenMap = Object.fromEntries(exchanged.map(({ loginServer, acrToken }) => [loginServer, acrToken]))
  core.setOutput('acr-tokens', JSON.stringify(tokenMap))
  if (exchanged.length === 1) {
    core.setOutput('acr-token', exchanged[0].acrToken)
  } else {
    core.debug('Multiple ACR registries specified; skipping singular acr-token output')
  }
  return tokenMap
}
