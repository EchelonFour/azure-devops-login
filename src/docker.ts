import * as core from '@actions/core'
import * as exec from '@actions/exec'

export async function dockerLogin(loginServer: string, acrToken: string): Promise<void> {
  core.debug(`Running docker login for ${loginServer}`)

  const res = await exec.getExecOutput(
    'docker',
    ['login', '--password-stdin', '--username', '00000000-0000-0000-0000-000000000000', loginServer],
    {
      ignoreReturnCode: true,
      silent: true,
      input: Buffer.from(acrToken),
    },
  )

  core.debug(`docker login stdout: ${res.stdout}`)
  core.debug(`docker login stderr: ${res.stderr}`)

  if (res.exitCode !== 0) {
    const output = res.stderr.trim() || res.stdout.trim()
    throw new Error(`docker login failed for ${loginServer} with exit code ${String(res.exitCode)}: ${output}`)
  }

  core.info(`Logged in to ${loginServer}`)
}
