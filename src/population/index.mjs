// People of all ages. The adults alone: ./adults.mjs.
import { drawBaby } from '../babies/sample.mjs';
import { drawChild } from '../children/sample.mjs';
import { createSampler } from './sampler.mjs';

export { AIDS, DIMENSIONS, aidShares, aidTables, definePopulation, percentile, percentileOf, populations, typicalPerson } from './sampler.mjs';
export const samplePeople = createSampler({ drawMinor: drawChild, drawInfant: drawBaby });
