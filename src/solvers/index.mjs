// Generic kinematics over a Skeleton with the contract's joint names.
// This layer never imports the assembly code, and the assembly code never imports it.
export { solveHandChain, solveTwoHandTargets, solveFingerGrasp } from './hand-ik.mjs';
export { solveArmClearance } from '../shared/arm-clearance.mjs';
export { solveWholeBodyReach } from './whole-body-ik.mjs';
export { slingArm } from './sling-arm.mjs';
export { planFootsteps, measureLegLength, measureLegs, evaluateLocomotionPose } from './footstep-pose.mjs';
export { shoulderGirdle } from '../shared/shoulder-girdle.mjs';
export { shoulderRhythm, armPlane, shoulderYield, clavicleDelta, scapulaDelta, SHOULDER_REST, SHOULDER_RAISED, SHOULDER_STRETCH } from '../shared/scapulohumeral.mjs';
export { claspHands, planHandInHand, evaluateHandInHand } from './hand-holding.mjs';
export { createFloorMotion } from './floor.mjs';
export { createLean } from './lean.mjs';
export { createCaneWalk } from './white-cane.mjs';
export { createKioskReach } from './kiosk.mjs';
export { planBoxLift, evaluateBoxLift } from './box-lift.mjs';
export { planCycling, evaluateCycling } from './cycling.mjs';
export { planDogWalk, evaluateDogWalk } from './dog-walk.mjs';
export { planHandshake, evaluateHandshake, planHandover, evaluateHandover, planGuiding, evaluateGuiding } from './encounters.mjs';
export { planSitToStand, evaluateSitToStandPose } from './sit-to-stand.mjs';
export { walkDuration, plateauSpeed } from './footstep-plan.mjs';
export { groundStairs, groundSlope, groundCobbles, groundHeightfield } from './ground.mjs';
export { footprintsAt, pressFootprints } from './footprints.mjs';
export { assessRoute, ROUTE_REFERENCES } from './route-report.mjs';
export { typicalWalker } from './walker.mjs';
export { measureOutline, withThings, riderOutline, outlineGap } from './outline.mjs';
export { trackAt } from './track.mjs';
export { planQueue, closestPair } from './queue.mjs';
export { planPassing, yieldTo } from './passing.mjs';
export { describeWalker, createMeetingActor } from './meeting-pose.mjs';
export { describeRider, createRiderActor } from './meeting-aids.mjs';
export { thingAt } from './track-wheels.mjs';
export { planHandrail, evaluateHandrail } from './handrail.mjs';
export {
  createFacialExpressionEngine, planFacialExpression, sampleFacialExpression, FACIAL_EMOTIONS, FACIAL_EXPRESSION_KEYS,
} from './facial-expression.mjs';
export { articulate, VISEMES } from './articulation.mjs';
export { claimSpeech, planSpeech, poseSound, sampleEmphasis, sampleUpperFace, sampleViseme, SPEECH_EFFORTS } from './speech.mjs';
export { readSpeech, SPEECH_FORMATS } from './speech-input.mjs';
export { readSpeaking, SPEAKING } from '../shared/speaking.mjs';
export { hearSpeech } from './speech-audio.mjs';
export { spell, SPELLED_LANGUAGES } from './spelling.mjs';
export { breathingRate, sampleBreathing, stepBreathing } from './breathing.mjs';
export { sampleBloodFlow, stepBloodFlow } from './blood-flow.mjs';
export { planSweating } from './sweating.mjs';
export { sampleShivering, shiver } from './shivering.mjs';
export {
  SOFT_TISSUE_REGIONS, sampleSoftTissue, compressSoftTissue, pressureForIndentation, solveSoftTissue, solveChestMotion, createTissueMotion,
} from './soft-tissue.mjs';
export { HAIR_STRUCTURES, createChainSolver, createHairPhysics, createHairSurface, extractHairColliders, extractWornColliders } from './hair-physics.mjs';
export { CHANNEL_REGIONS, channelRegion, channelMask, composeChannels, createChannelMixer } from './channel-mixer.mjs';
export { createEmotionTimeline } from './emotion-timeline.mjs';
export { planSitting } from './ways-to-sit.mjs';
export { planStanding } from './ways-to-stand.mjs';
export { createArrival } from './walk-to-stand.mjs';
export { planGroup, sampleGroup } from './group.mjs';
export { createGroupActor } from './group-pose.mjs';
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
export { createPocketHands } from './pocket-hands.mjs';
export { prepareClothes } from './garment-ahead.mjs';
export { solveGrip } from './grip.mjs';
export { createTouch } from './touch.mjs';
export { claimSigning, createSigner } from './signing.mjs';
export { GRIPS as TOUCH_GRIPS } from './touch-grips.mjs';
export { PLACE_NAMES as TOUCH_PLACES } from '../shared/touch-places.mjs';
export { planDining } from './dining.mjs';
export { createTongueMotion } from './tongue.mjs';
export { planManipulation } from './manipulation.mjs';
export { createPhoneInteraction, samplePhoneGesture } from './phone-interaction.mjs';
export { gripTarget } from './hand-ik.mjs';
export { planHandshape, solveHandshape } from './handshapes.mjs';
export { planHandTransition } from './hand-transition.mjs';
export { motionPath, pointAt, directionAt, partVertices, movingGeometry } from './rigid-motion.mjs';
export { assessLoad, gripStrength, strengthReferences, frictionPresets, hardwarePresets } from './load.mjs';
export { conversationLookahead, handSpans, planConversation, sampleConversation } from './conversation.mjs';
export { claimConversation, measureConversationRig } from './conversation-rig.mjs';
export { planPush, planKerb, evaluatePush, samplePushedThing, chestTarget, assessPush, assessKerb, attendantPush } from './push.mjs';
export { assessCorner } from './push-corner.mjs';
export { fitRider, planRide, rideAlong, rideMotion, ridePose, carryRider, evaluateRide, rideHands } from './ride.mjs';
export { pushCycle, handPoint, MANUAL_RIM, PUSH_DEFAULTS, RECOVERY } from './push-cycle.mjs';
export { planPropel, samplePropelled, propelPose, evaluatePropel } from './propel.mjs';
export { fitAid, planAided, evaluateAided } from './aided.mjs';
export { vehicles, vehicleMotion } from './vehicle-motion.mjs';
export { planPassenger, evaluatePassenger } from './passenger.mjs';
export { standHold } from './hand-holds.mjs';
export { steadyCycle } from './steady-cycle.mjs';
export { planDrive, readVehicle, sampleDrive, samplePath } from './drive.mjs';
export { fitDriver, poseDriver, evaluateDrive, checkDriver } from './drive-body.mjs';
export { findWay } from './drive-route.mjs';
export { bodyCapsules } from './body-capsules.mjs';
export { createHangingSolver } from '../shared/hanging.mjs';
export { createHangingMotion, settleHanging } from './hanging-motion.mjs';
export { evaluateCarEntry, planCarEntry, checkSeatbelt, fitSeatbelt, fitCarDriver, planDriving, evaluateDriving } from './driving.mjs';
export { fitScooterRider, planScooterRide, evaluateScooterRide } from './scooter.mjs';
export { createWeather, createWetLook, createRainfall } from './weather.mjs';
export { createUmbrellaHold } from './rain.mjs';
export { FLUIDS, describeImpact, describeJet, flightAt, planFluid, playFluidEvents, readFluid, sampleFilm, sampleFluid, sampleStrand, viscosityAt } from './biofluids.mjs';
export { meshSurface, planeSurface } from './fluid-surface.mjs';
export { BLEEDS, arterialPressure, bloodLook, bloodOf, bloodStage, bruiseAbsorption, bruisePigments, planBleeding, woundFlow, woundStage } from './bleeding.mjs';

export { createContactIndent } from './contact-indent.mjs';
