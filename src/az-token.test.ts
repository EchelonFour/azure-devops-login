import type * as childProcess from 'node:child_process'

import { jest } from '@jest/globals'

import * as identity from '../__fixtures__/azure-identity.js'
import * as core from '../__fixtures__/core.js'

jest.unstable_mockModule('@actions/core', () => core)
jest.unstable_mockModule('node:child_process', () => ({
  exec: jest.fn(),
}))
jest.unstable_mockModule('@azure/identity', () => identity)

const { clearCredentialCache, getAcrEntraTokenFromAz, getAdoTokenFromAz } = await import('./az-token.js')

const ADO_SCOPE = '499b84ac-1321-427f-aa17-267ca6975798/.default'
const ACR_SCOPE = 'https://containerregistry.azure.net/.default'

interface ScopeEntryPoint {
  name: string
  getToken: () => Promise<string>
  expectedScope: string
  setsTokenOutput: boolean
}

const scopeEntryPoints: ScopeEntryPoint[] = [
  {
    name: 'getAdoTokenFromAz',
    getToken: getAdoTokenFromAz,
    expectedScope: ADO_SCOPE,
    setsTokenOutput: true,
  },
  {
    name: 'getAcrEntraTokenFromAz',
    getToken: getAcrEntraTokenFromAz,
    expectedScope: ACR_SCOPE,
    setsTokenOutput: false,
  },
]

const mockExec = jest.mocked((await import('node:child_process')).exec)

function buildMockExec(stdout: string, stderr = ''): void {
  mockExec.mockImplementation(((_command, options, callback) => {
    if (options?.encoding !== 'utf8') {
      throw new Error('Expected encoding to be utf8')
    }
    if (typeof callback !== 'function') {
      throw new Error('Expected callback to be a function')
    }
    const callbackRealType = callback as unknown as (
      error: Error | null,
      values: { stdout: string; stderr: string },
    ) => void
    callbackRealType(null, { stdout, stderr })
  }) as typeof childProcess.exec)
}

function buildMockExecError(error: Error): void {
  mockExec.mockImplementation(((_command, _options, callback) => {
    if (typeof callback !== 'function') {
      throw new Error('Expected callback to be a function')
    }
    const callbackRealType = callback as unknown as (
      err: Error | null,
      values: { stdout: string; stderr: string },
    ) => void
    callbackRealType(error, { stdout: '', stderr: '' })
  }) as typeof childProcess.exec)
}

describe('az tool authentication', () => {
  interface AzToolInputCase extends ScopeEntryPoint {
    inputCase: string
    inputs: Record<string, string>
  }

  const partialInputCases = scopeEntryPoints.flatMap((entry): AzToolInputCase[] => [
    {
      ...entry,
      inputCase: 'neither tenant-id nor client-id is provided',
      inputs: {},
    },
    {
      ...entry,
      inputCase: 'only tenant-id is provided',
      inputs: { 'tenant-id': 'tenant-id' },
    },
    {
      ...entry,
      inputCase: 'only client-id is provided',
      inputs: { 'client-id': 'client-id' },
    },
  ])

  const invalidAzOutputCases = scopeEntryPoints.flatMap((entry) => [
    {
      ...entry,
      scenario: 'JSON parsing fails',
      stdout: 'invalid json',
      expectedError: 'Error parsing az tool output:',
    },
    {
      ...entry,
      scenario: 'output is null',
      stdout: 'null',
      expectedError: 'Az tool output is not a valid object',
    },
    {
      ...entry,
      scenario: 'output is not an object',
      stdout: JSON.stringify('string-value'),
      expectedError: 'Az tool output is not a valid object',
    },
    {
      ...entry,
      scenario: 'accessToken is missing from output',
      stdout: JSON.stringify({ someOtherField: 'value' }),
      expectedError: 'No access token found in az tool output',
    },
    {
      ...entry,
      scenario: 'accessToken is not a string',
      stdout: JSON.stringify({ accessToken: 123 }),
      expectedError: 'No access token found in az tool output',
    },
  ])

  beforeEach(() => {
    jest.clearAllMocks()
    clearCredentialCache()
    core.getInput.mockReturnValue('')
  })

  test.each(partialInputCases)(
    '$name acquires token via az tool when $inputCase',
    async ({ getToken, expectedScope, setsTokenOutput, inputs }) => {
      const mockToken = 'mock-access-token'
      core.getInput.mockImplementation((name: string) => inputs[name] ?? '')
      buildMockExec(JSON.stringify({ accessToken: mockToken }))

      const result = await getToken()

      expect(result).toBe(mockToken)
      expect(mockExec).toHaveBeenCalledWith(
        `az account get-access-token --scope '${expectedScope}' -o json`,
        { encoding: 'utf8' },
        expect.any(Function),
      )
      expect(core.setSecret).toHaveBeenCalledWith(mockToken)
      expect(identity.ClientAssertionCredential).not.toHaveBeenCalled()
      if (setsTokenOutput) {
        expect(core.setOutput).toHaveBeenCalledWith('token', mockToken)
      } else {
        expect(core.setOutput).not.toHaveBeenCalled()
      }
    },
  )

  test.each(invalidAzOutputCases)('$name throws when $scenario', async ({ getToken, stdout, expectedError }) => {
    buildMockExec(stdout, 'az stderr details')

    await expect(getToken()).rejects.toThrow(expectedError)
    expect(core.error).toHaveBeenCalledWith('Error acquiring token from az tool')
    expect(core.setSecret).not.toHaveBeenCalled()
    expect(core.setOutput).not.toHaveBeenCalled()
  })

  test.each(scopeEntryPoints)('$name rejects when az CLI execution fails', async ({ getToken }) => {
    buildMockExecError(new Error('az command failed'))

    await expect(getToken()).rejects.toThrow('az command failed')
    expect(core.setSecret).not.toHaveBeenCalled()
    expect(core.setOutput).not.toHaveBeenCalled()
  })
})

describe('direct assertion authentication', () => {
  const directInputs: Record<string, string> = {
    'tenant-id': 'tenant-id',
    'client-id': 'client-id',
    audience: 'mock-audience',
  }

  beforeEach(() => {
    jest.clearAllMocks()
    clearCredentialCache()
    core.getInput.mockImplementation((name: string) => directInputs[name] ?? '')
  })

  test.each(scopeEntryPoints)(
    '$name acquires token via client assertion for expected scope',
    async ({ getToken, expectedScope, setsTokenOutput }) => {
      identity.mockGetToken.mockResolvedValue({ token: 'mock-token' } as never)
      core.getIDToken.mockResolvedValue('mock-id-token')

      const result = await getToken()

      expect(result).toBe('mock-token')
      expect(core.setSecret).toHaveBeenCalledWith('mock-token')
      expect(core.getInput).toHaveBeenCalledWith('audience', { required: true })
      expect(core.getIDToken).toHaveBeenCalledWith('mock-audience')
      expect(identity.ClientAssertionCredential).toHaveBeenCalledWith('tenant-id', 'client-id', expect.any(Function))
      expect(identity.mockGetToken).toHaveBeenCalledWith(expectedScope, undefined)
      expect(mockExec).not.toHaveBeenCalled()
      if (setsTokenOutput) {
        expect(core.setOutput).toHaveBeenCalledWith('token', 'mock-token')
      } else {
        expect(core.setOutput).not.toHaveBeenCalled()
      }
    },
  )

  test.each(scopeEntryPoints)('$name throws when credential fails to get token', async ({ getToken }) => {
    identity.mockGetToken.mockRejectedValue(new Error('Token acquisition failed'))
    core.getIDToken.mockResolvedValue('mock-id-token')

    await expect(getToken()).rejects.toThrow('Token acquisition failed')
    expect(core.setSecret).not.toHaveBeenCalled()
    expect(core.setOutput).not.toHaveBeenCalled()
  })

  it('reuses cached credential and OIDC ID token when calling for each scope', async () => {
    identity.mockGetToken
      .mockResolvedValueOnce({ token: 'first-token' } as never)
      .mockResolvedValueOnce({ token: 'second-token' } as never)
    core.getIDToken.mockResolvedValue('mock-id-token')

    const firstResult = await getAcrEntraTokenFromAz()
    const secondResult = await getAdoTokenFromAz()

    expect(firstResult).toBe('first-token')
    expect(secondResult).toBe('second-token')
    expect(identity.ClientAssertionCredential).toHaveBeenCalledTimes(1)
    expect(core.getIDToken).toHaveBeenCalledTimes(1)
    expect(identity.mockGetToken).toHaveBeenNthCalledWith(1, ACR_SCOPE, undefined)
    expect(identity.mockGetToken).toHaveBeenNthCalledWith(2, ADO_SCOPE, undefined)
  })
})
