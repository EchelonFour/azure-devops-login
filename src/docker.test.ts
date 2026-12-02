import type * as exec from '@actions/exec'
import { jest } from '@jest/globals'

import * as core from '../__fixtures__/core.js'

const mockGetExecOutput = jest.fn<typeof exec.getExecOutput>()

jest.unstable_mockModule('@actions/core', () => core)
jest.unstable_mockModule('@actions/exec', () => ({
  getExecOutput: mockGetExecOutput,
}))

const { dockerLogin } = await import('./docker.js')

describe('dockerLogin', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('should execute docker login via @actions/exec and pass token on stdin', async () => {
    mockGetExecOutput.mockResolvedValue({ exitCode: 0, stdout: 'Login Succeeded\n', stderr: '' })

    await dockerLogin('myregistry.azurecr.io', 'mock-acr-token')

    expect(mockGetExecOutput).toHaveBeenCalledWith(
      'docker',
      ['login', '--password-stdin', '--username', '00000000-0000-0000-0000-000000000000', 'myregistry.azurecr.io'],
      {
        ignoreReturnCode: true,
        silent: true,
        input: Buffer.from('mock-acr-token'),
      },
    )
    expect(core.info).toHaveBeenCalledWith('Logged in to myregistry.azurecr.io')
  })

  it('should reject when docker login exits with non-zero code', async () => {
    mockGetExecOutput.mockResolvedValue({
      exitCode: 1,
      stdout: '',
      stderr: 'Error response from daemon: unauthorized\n',
    })

    await expect(dockerLogin('myregistry.azurecr.io', 'bad-token')).rejects.toThrow(
      'docker login failed for myregistry.azurecr.io with exit code 1: Error response from daemon: unauthorized',
    )
  })

  it('should fall back to stdout when stderr is empty on non-zero exit code', async () => {
    mockGetExecOutput.mockResolvedValue({
      exitCode: 1,
      stdout: 'Login failed on stdout\n',
      stderr: '',
    })

    await expect(dockerLogin('myregistry.azurecr.io', 'bad-token')).rejects.toThrow(
      'docker login failed for myregistry.azurecr.io with exit code 1: Login failed on stdout',
    )
  })

  it('should reject when getExecOutput rejects', async () => {
    mockGetExecOutput.mockRejectedValue(new Error('Unable to locate executable file: docker'))

    await expect(dockerLogin('myregistry.azurecr.io', 'mock-acr-token')).rejects.toThrow(
      'Unable to locate executable file: docker',
    )
  })
})
