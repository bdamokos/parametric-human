// Generic kinematics over a Skeleton with the contract's joint names.
// This layer never imports the assembly code, and the assembly code never imports it.
export { solveHandChain, solveTwoHandTargets, solveFingerGrasp } from './hand-ik.mjs';
export { solveArmClearance } from '../shared/arm-clearance.mjs';
export { solveWholeBodyReach } from './whole-body-ik.mjs';
export { planFootsteps, measureLegLength, measureLegs, evaluateLocomotionPose } from './footstep-pose.mjs';
export { shoulderGirdle } from '../shared/shoulder-girdle.mjs';
export { shoulderRhythm, armPlane, shoulderYield, clavicleDelta, scapulaDelta, SHOULDER_REST, SHOULDER_RAISED, SHOULDER_STRETCH } from '../shared/scapulohumeral.mjs';
export { claspHands, planHandInHand, evaluateHandInHand } from './hand-holding.mjs';
export { planSitToStand, evaluateSitToStandPose } from './sit-to-stand.mjs';
export { walkDuration, plateauSpeed } from './footstep-plan.mjs';
export { groundStairs, groundSlope, groundCobbles, groundHeightfield } from './ground.mjs';
export { footprintsAt, pressFootprints } from './footprints.mjs';
export { assessRoute, ROUTE_REFERENCES } from './route-report.mjs';
export { typicalWalker } from './walker.mjs';
export { planHandrail, evaluateHandrail } from './handrail.mjs';
export {
  createFacialExpressionEngine, planFacialExpression, sampleFacialExpression, FACIAL_EMOTIONS, FACIAL_EXPRESSION_KEYS,
} from './facial-expression.mjs';
export { articulate, VISEMES } from './articulation.mjs';
export { claimSpeech, planSpeech, poseSound, sampleEmphasis, sampleViseme, SPEECH_EFFORTS } from './speech.mjs';
export { readSpeech, SPEECH_FORMATS } from './speech-input.mjs';
export { hearSpeech } from './speech-audio.mjs';
export { spell, SPELLED_LANGUAGES } from './spelling.mjs';
export { breathingRate, sampleBreathing, stepBreathing } from './breathing.mjs';
export { sampleBloodFlow, stepBloodFlow } from './blood-flow.mjs';
export {
  SOFT_TISSUE_REGIONS, sampleSoftTissue, compressSoftTissue, pressureForIndentation, solveSoftTissue, createTissueMotion,
} from './soft-tissue.mjs';
export { HAIR_STRUCTURES, createChainSolver, createHairPhysics, createHairSurface, extractHairColliders, extractWornColliders } from './hair-physics.mjs';
export { CHANNEL_REGIONS, channelRegion, channelMask, composeChannels, createChannelMixer } from './channel-mixer.mjs';
export { createEmotionTimeline } from './emotion-timeline.mjs';
export { sampleMotorNoise, samplePosturalSway, sampleStance, sampleHandTremor, sampleGait } from './motor-variability.mjs';
export { createIdleLife } from './idle-life.mjs';
export { planArmMotion, prepareArmMotion, createArmMotion } from './arm-motion.mjs';
export { createPortraitAttention, sampleEyeLife } from './portrait-attention.mjs';
export {
  createOcularGaze, planGazeShifts, planReading, planInspection, appendReading, appendInspection, sampleOcularGaze,
  samplePupil, pupilDiameter, pupilSizeFor, saccadeDuration, saccadeMainSequence, gazeAnatomyOf, ocularLimits,
} from './ocular-gaze.mjs';
export { createClothSim, extractClothColliders, bakeCloth } from './cloth-drape.mjs';
export { createGarmentMotion } from './garment-motion.mjs';
export { prepareClothes } from './garment-ahead.mjs';
export { solveGrip } from './grip.mjs';
export { createPhoneInteraction, samplePhoneGesture } from './phone-interaction.mjs';
export { gripTarget } from './hand-ik.mjs';
export { planHandshape, solveHandshape } from './handshapes.mjs';
export { planHandTransition } from './hand-transition.mjs';
export { motionPath, pointAt, directionAt, partVertices, movingGeometry } from './rigid-motion.mjs';
export { assessLoad, gripStrength, strengthReferences, frictionPresets, hardwarePresets } from './load.mjs';
