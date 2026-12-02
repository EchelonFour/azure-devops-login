import { jest } from '@jest/globals'

import type {
  getAdoTokenFromAz as getAdoTokenFromAzType,
  getAcrEntraTokenFromAz as getAcrEntraTokenFromAzType,
} from '../src/az-token.js'

export const getAdoTokenFromAz = jest.fn<typeof getAdoTokenFromAzType>()
export const getAcrEntraTokenFromAz = jest.fn<typeof getAcrEntraTokenFromAzType>()
