import fetchMock from '@fetch-mock/jest'
import { jest } from '@jest/globals'

import * as azToken from '../__fixtures__/az-token.js'
import * as core from '../__fixtures__/core.js'

jest.unstable_mockModule('@actions/core', () => core)
jest.unstable_mockModule('./az-token.js', () => azToken)

const { loginToAcrRegistries, normalizeAcrRegistry } = await import('./acr-token.js')

describe('normalizeAcrRegistry', () => {
  it('should append .azurecr.io when given a short registry name', () => {
    expect(normalizeAcrRegistry('myregistry')).toBe('myregistry.azurecr.io')
  })

  it('should trim whitespace and lowercase registry names', () => {
    expect(normalizeAcrRegistry('  MyRegistry  ')).toBe('myregistry.azurecr.io')
  })

  it('should preserve full login servers and custom domains', () => {
    expect(normalizeAcrRegistry('myregistry.azurecr.io')).toBe('myregistry.azurecr.io')
    expect(normalizeAcrRegistry('myregistry.azurecr.us')).toBe('myregistry.azurecr.us')
    expect(normalizeAcrRegistry('containers.contoso.com')).toBe('containers.contoso.com')
  })

  it('should strip http/https scheme and trailing slashes', () => {
    expect(normalizeAcrRegistry('https://myregistry.azurecr.io/')).toBe('myregistry.azurecr.io')
    expect(normalizeAcrRegistry('http://myregistry.azurecr.io///')).toBe('myregistry.azurecr.io')
  })

  it('should throw on empty registry values', () => {
    expect(() => normalizeAcrRegistry('')).toThrow('Invalid ACR registry')
    expect(() => normalizeAcrRegistry('https://')).toThrow('Invalid ACR registry')
  })
})

describe('loginToAcrRegistries', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    fetchMock.mockGlobal()
  })

  afterEach(() => {
    fetchMock.mockRestore()
  })

  it('should return empty map and do nothing when registries list is empty', async () => {
    const result = await loginToAcrRegistries([])

    expect(result).toEqual({})
    expect(azToken.getAcrEntraTokenFromAz).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveFetched()
    expect(core.setOutput).not.toHaveBeenCalled()
  })

  it('should exchange Entra token, mask secret, and set both outputs for a single registry', async () => {
    azToken.getAcrEntraTokenFromAz.mockResolvedValue('mock-entra-token')
    fetchMock.post('https://myacr.azurecr.io/oauth2/exchange', {
      refresh_token: 'single-acr-token',
    })

    const result = await loginToAcrRegistries(['myacr'])

    expect(result).toEqual({ 'myacr.azurecr.io': 'single-acr-token' })
    expect(fetchMock).toHavePosted('https://myacr.azurecr.io/oauth2/exchange', {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    })
    expect(fetchMock.callHistory.lastCall()?.options.body).toBe(
      'grant_type=access_token&service=myacr.azurecr.io&access_token=mock-entra-token',
    )
    expect(core.setSecret).toHaveBeenCalledWith('single-acr-token')
    expect(core.setOutput).toHaveBeenCalledWith(
      'acr-tokens',
      JSON.stringify({ 'myacr.azurecr.io': 'single-acr-token' }),
    )
    expect(core.setOutput).toHaveBeenCalledWith('acr-token', 'single-acr-token')
  })

  it('should deduplicate registries and output only acr-tokens map for multiple servers', async () => {
    azToken.getAcrEntraTokenFromAz.mockResolvedValue('mock-entra-token')
    fetchMock
      .post('https://first.azurecr.io/oauth2/exchange', { refresh_token: 'token-first' })
      .post('https://second.azurecr.io/oauth2/exchange', { refresh_token: 'token-second' })

    const result = await loginToAcrRegistries([
      'first',
      'first.azurecr.io',
      'https://FIRST.azurecr.io/',
      'second.azurecr.io',
    ])

    expect(result).toEqual({
      'first.azurecr.io': 'token-first',
      'second.azurecr.io': 'token-second',
    })
    expect(azToken.getAcrEntraTokenFromAz).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveFetchedTimes(2)
    expect(core.setOutput).toHaveBeenCalledTimes(1)
    expect(core.setOutput).toHaveBeenCalledWith(
      'acr-tokens',
      JSON.stringify({
        'first.azurecr.io': 'token-first',
        'second.azurecr.io': 'token-second',
      }),
    )
  })

  it('should throw when HTTP response is not ok', async () => {
    azToken.getAcrEntraTokenFromAz.mockResolvedValue('bad-token')
    fetchMock.post('https://myregistry.azurecr.io/oauth2/exchange', {
      status: 401,
      body: 'Unauthorized',
    })

    await expect(loginToAcrRegistries(['myregistry.azurecr.io'])).rejects.toThrow(
      'Failed to exchange Entra token for ACR token on myregistry.azurecr.io (HTTP 401): Unauthorized',
    )
  })

  it('should throw when refresh_token is missing from response', async () => {
    azToken.getAcrEntraTokenFromAz.mockResolvedValue('mock-entra-token')
    fetchMock.post('https://myregistry.azurecr.io/oauth2/exchange', {
      unexpected: 'value',
    })

    await expect(loginToAcrRegistries(['myregistry.azurecr.io'])).rejects.toThrow(
      'No refresh_token found in ACR exchange response for myregistry.azurecr.io',
    )
  })
})
