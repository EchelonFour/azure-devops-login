import { exec } from 'node:child_process'
import { promisify } from 'node:util'

import * as core from '@actions/core'
import { ClientAssertionCredential } from '@azure/identity'

const execAsync = promisify(exec)

const ADO_SCOPE = '499b84ac-1321-427f-aa17-267ca6975798/.default' // this scope is for Azure DevOps and lets you do package operations
const ACR_SCOPE = 'https://containerregistry.azure.net/.default'

type AzureScope = typeof ACR_SCOPE | typeof ADO_SCOPE

let cachedCredential: ClientAssertionCredential | undefined = undefined
let cachedIdToken: string | undefined = undefined

export function clearCredentialCache(): void {
  cachedCredential = undefined
  cachedIdToken = undefined
}

async function getTokenFromAzTool(scope: AzureScope): Promise<string> {
  core.debug(`Getting token from az tool for scope ${scope}`)

  const { stdout, stderr } = await execAsync(`az account get-access-token --scope '${scope}' -o json`, {
    encoding: 'utf8',
  })

  try {
    const result = JSON.parse(stdout) as unknown
    if (typeof result !== 'object' || result === null) {
      throw new Error('Az tool output is not a valid object')
    }
    if (!('accessToken' in result) || typeof result.accessToken !== 'string') {
      throw new Error('No access token found in az tool output')
    }
    core.setSecret(result.accessToken)
    return result.accessToken
  } catch (error) {
    core.error(`Error acquiring token from az tool`)
    core.debug(`az tool output: ${stdout}`)
    core.debug(`az tool stderr: ${stderr}`)
    const errorMessage = error instanceof Error ? error.message : String(error)
    throw new Error(`Error parsing az tool output: ${errorMessage}. ${stderr}`, { cause: error })
  }
}
async function getIdToken(): Promise<string> {
  if (cachedIdToken !== undefined) {
    return cachedIdToken
  }
  const idToken = await core.getIDToken(core.getInput('audience', { required: true }))
  cachedIdToken = idToken
  return idToken
}

async function getTokenFromDirectAssertion(tenantId: string, clientId: string, scope: AzureScope): Promise<string> {
  cachedCredential ??= new ClientAssertionCredential(tenantId, clientId, async () => getIdToken())
  const { token } = await cachedCredential.getToken(scope)
  core.setSecret(token)
  return token
}

async function acquireToken(scope: AzureScope): Promise<string> {
  const tenantId = core.getInput('tenant-id')
  const clientId = core.getInput('client-id')

  if (tenantId && clientId) {
    core.debug('Getting token using direct client assertion method')
    return getTokenFromDirectAssertion(tenantId, clientId, scope)
  } else {
    core.debug('Getting token using az tool method')
    return getTokenFromAzTool(scope)
  }
}

export async function getAdoTokenFromAz(): Promise<string> {
  const token = await acquireToken(ADO_SCOPE)
  core.setOutput('token', token)
  return token
}

export async function getAcrEntraTokenFromAz(): Promise<string> {
  return acquireToken(ACR_SCOPE)
}
