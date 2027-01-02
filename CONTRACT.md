# Contract

[`contract.json`](contract.json) lists the names, ranges and registry defaults.

## Asset schema

`loadHuman` and `assembleHuman` require schema 4. Build the GLBs and runtime from the same checkout. Match joints by name and fit custom garments to the loaded skeleton.

## Conventions

Use metres with +Y up, +Z forward and +X towards the figure’s left. Joint controls, `root.pitch`, `root.roll` and facial solver output use degrees. `root.yaw` and kinematic solvers use radians.

## Package exports

| Subpath | Exports |
| --- | --- |
| `parametric-human` | `assembleHuman`, `prepareHuman`, `ageAmounts`, `ageingTraits`, `breathVapor`, `nursingHold`, `createPoseBridge`, `groundPose`, `supportHeights`, `restingHeight`, `rebind`, `createHelperDriver`, `createGazeDriver`, `createStudioLights`, `definePlugin`, `definePart`, `planLevel`, `measureDevice`, `fittedPositions`, `transferSkin`, `bindGarment`, `cutGarment`, `hideCovered`, `createLibrary`, `library`, `hairStrands`, `nailTemplate`, `hangs`, `figureContact`, `pierces`, `PREGNANT`, `readPregnancy`, `pregnancyAmounts`, `pregnancyOf`, `setWatchTime`, `castHold`, `createFamilyRegistry`, `families`, `contract` |
| `parametric-human/solvers` | `WALKING_MOODS`, `shiver`, `sampleShivering`, `slingArm`, `readSpeaking`, `SPEAKING`, `prepareClothes`, `createSigner`, `claimSigning`, `createTouch`, `TOUCH_GRIPS`, `TOUCH_PLACES`, `solveArmClearance`, `solveGrip`, `gripTarget`, `motionPath`, `pointAt`, `directionAt`, `partVertices`, `movingGeometry`, `assessLoad`, `gripStrength`, `strengthReferences`, `frictionPresets`, `hardwarePresets`, `solveHandChain`, `solveTwoHandTargets`, `shoulderGirdle`, `solveFingerGrasp`, `solveHandshape`, `planHandshape`, `planHandTransition`, `createPocketHands`, `solveWholeBodyReach`, `planFootsteps`, `createArrival`, `planStanding`, `planSitting`, `measureLegLength`, `measureLegs`, `evaluateLocomotionPose`, `walkDuration`, `plateauSpeed`, `groundStairs`, `groundSlope`, `groundCobbles`, `groundHeightfield`, `footprintsAt`, `pressFootprints`, `assessRoute`, `ROUTE_REFERENCES`, `typicalWalker`, `planHandrail`, `evaluateHandrail`, `planPush`, `planKerb`, `evaluatePush`, `samplePushedThing`, `chestTarget`, `assessPush`, `assessKerb`, `attendantPush`, `assessCorner`, `fitRider`, `planRide`, `rideAlong`, `rideMotion`, `ridePose`, `carryRider`, `rideHands`, `evaluateRide`, `pushCycle`, `handPoint`, `MANUAL_RIM`, `PUSH_DEFAULTS`, `RECOVERY`, `planPropel`, `samplePropelled`, `propelPose`, `evaluatePropel`, `fitAid`, `standHold`, `planPassenger`, `evaluatePassenger`, `vehicles`, `vehicleMotion`, `planAided`, `evaluateAided`, `steadyCycle`, `planDrive`, `readVehicle`, `sampleDrive`, `samplePath`, `fitDriver`, `poseDriver`, `evaluateDrive`, `checkDriver`, `findWay`, `bodyCapsules`, `planGroup`, `sampleGroup`, `createGroupActor`, `measureOutline`, `describeWalker`, `describeRider`, `withThings`, `riderOutline`, `outlineGap`, `planQueue`, `planPassing`, `closestPair`, `yieldTo`, `trackAt`, `thingAt`, `createMeetingActor`, `createRiderActor`, `createHangingSolver`, `createHangingMotion`, `settleHanging`, and the shared exports listed in the solver subpaths below |
| `parametric-human/solvers/corridor` | `sampleCorridor`, `corridorWalkLoad`, `applyCorridorPose`. See [Corridor passing](docs/corridor-passing.md) |
| `parametric-human/solvers/composer` | `createMotionComposer`. See [Motion composition](docs/motion-composer.md) |
| `parametric-human/solvers/chain` | `planChain`, `ChainError`. See [Solvers in a row](docs/motion-chain.md) |
| `parametric-human/solvers/facial-expression` | `planFacialExpression`, `sampleFacialExpression`, `createFacialExpressionEngine`, `FACIAL_EMOTIONS`, `FACIAL_EXPRESSION_KEYS` |
| `parametric-human/solvers/cloth-drape` | `createClothSim`, `extractClothColliders`, `bakeCloth` |
| `parametric-human/solvers/garment-motion` | `createGarmentMotion` |
| `parametric-human/solvers/hand-ik` | `gripTarget`, `solveFingerGrasp`, `solveHandChain`, `solveTwoHandTargets` |
| `parametric-human/solvers/whole-body-ik` | `solveWholeBodyReach` |
| `parametric-human/solvers/footstep` | `evaluateLocomotionPose`, `measureLegLength`, `measureLegs`, `planFootsteps`, `plateauSpeed`, `walkDuration`. See [Walking](docs/solvers.md#walking) |
| `parametric-human/solvers/grip` | `solveGrip`. No Three.js. See [Grips and loads](docs/solvers.md#grips-and-loads) |
| `parametric-human/solvers/load` | `assessLoad`, `frictionPresets`, `gripStrength`, `hardwarePresets`, `strengthReferences`. No Three.js |
| `parametric-human/solvers/rigid-motion` | `directionAt`, `motionPath`, `movingGeometry`, `partVertices`, `pointAt`. No Three.js |
| `parametric-human/solvers/gravity` | `EARTH_GRAVITY`, `GRAVITY_PRESETS`, `resolveGravity`, `floorGravity` |
| `parametric-human/solvers/biofluids` | `FLUIDS`, `describeImpact`, `describeJet`, `flightAt`, `planFluid`, `playFluidEvents`, `readFluid`, `sampleFilm`, `sampleFluid`, `sampleStrand`, `viscosityAt`. See [Liquids](docs/fluids.md) |
| `parametric-human/solvers/fluid-surface` | `meshSurface`, `planeSurface`. See [Liquids](docs/fluids.md) |
| `parametric-human/physiology/fluid-mesh` | `createFluidMesh`, `figureOpenings`, `figureSurface`. See [Liquids](docs/fluids.md) |
| `parametric-human/solvers/bleeding` | `BLEEDS`, `arterialPressure`, `bloodLook`, `bloodOf`, `bloodStage`, `bruiseAbsorption`, `bruisePigments`, `planBleeding`, `woundFlow`, `woundStage`. See [Bleeding](docs/fluids.md#bleeding) |
| `parametric-human/physiology/reflexes` | `REFLEXES`, `breathCloud`, `planReflex`, `reflexFluids`, `sampleReflex`, `withReflex`. See [Reflexes](docs/fluids.md#reflexes) |
| `parametric-human/solvers/touch` | `createTouch` |
| `parametric-human/solvers/landmark-contact` | `createLandmarkContact`, `LANDMARKS`, `LANDMARK_ACTIONS`. See [Landmark contact](docs/landmark-contact.md) |
| `parametric-human/solvers/contact-indent` | `createContactIndent`. See [Contact indentation](docs/contact-indent.md) |
| `parametric-human/solvers/breathing` | `sampleBreathing`, `stepBreathing`, `breathingRate`, `planRecovery`, `sampleRecovery`. See [Getting the breath back](docs/life.md#getting-the-breath-back) |
| `parametric-human/solvers/motor-variability` | `sampleMotorNoise`, `samplePosturalSway`, `sampleStance`, `sampleHandTremor`, `sampleGait` |
| `parametric-human/solvers/soft-tissue` | `SOFT_TISSUE_REGIONS`, `sampleSoftTissue`, `compressSoftTissue`, `pressureForIndentation`, `solveSoftTissue`, `solveChestMotion`, `createTissueMotion` |
| `parametric-human/solvers/muscle-tissue` | `MUSCLE_GROUPS`, `forearmTwistProfile`, `measureForearmTwist`, `sampleMuscleTension`, `sampleSeatedCompression`, `createMuscleTissue`. See [Muscle tension, forearm twist and seated compression](docs/muscle-tissue.md) |
| `parametric-human/solvers/hair-physics` | `HAIR_STRUCTURES`, `createChainSolver`, `createHairPhysics`, `createHairSurface`, `extractHairColliders`, `extractWornColliders`. See [hair wrapping and contact](docs/hair-physics.md#the-surface) |
| `parametric-human/solvers/idle-life` | `createIdleLife`. See [Ordinary ways to stand](docs/life.md#ordinary-ways-to-stand) |
| `parametric-human/solvers/channel-mixer` | `createChannelMixer`, `composeChannels`, `channelMask`, `channelRegion`, `CHANNEL_REGIONS` |
| `parametric-human/solvers/emotion-timeline` | `createEmotionTimeline` |
| `parametric-human/solvers/portrait-attention` | `createPortraitAttention`, `sampleEyeLife` |
| `parametric-human/solvers/ocular-gaze` | `createOcularGaze`, `planGazeShifts`, `planReading`, `planInspection`, `appendReading`, `appendInspection`, `sampleOcularGaze`, `samplePupil`, `pupilDiameter`, `pupilSizeFor`, `saccadeDuration`, `saccadeMainSequence`, `gazeAnatomyOf`, `ocularLimits` |
| `parametric-human/solvers/articulation` | `articulate`, `VISEMES` |
| `parametric-human/solvers/speech` | `planSpeech`, `sampleViseme`, `sampleUpperFace`, `poseSound`, `sampleEmphasis`, `claimSpeech`, `SPEECH_EFFORTS`. See [lip-sync](docs/speech.md) |
| `parametric-human/solvers/speech-input` | `readSpeech`, `SPEECH_FORMATS` |
| `parametric-human/solvers/speech-audio` | `hearSpeech` |
| `parametric-human/solvers/speech-breath` | `breatheSpeech`, `sampleSpeechBreath`. See [breath](docs/speech.md#breath) |
| `parametric-human/solvers/conversation` | `planConversation`, `sampleConversation`, `handSpans`, `conversationLookahead`. See [conversation](docs/conversation.md) |
| `parametric-human/solvers/conversation-rig` | `measureConversationRig`, `claimConversation` |
| `parametric-human/solvers/spelling` | `spell`, `SPELLED_LANGUAGES` |
| `parametric-human/solvers/signing` | `createSigner`, `claimSigning`. See [Finger-spelling and signs](docs/signing.md) |
| `parametric-human/signs/bsl` | `default`: pack with the alphabet of British Sign Language. Plain data under CC0, no Three.js |
| `parametric-human/signs/dgs` | `default`: the same for German Sign Language |
| `parametric-human/signs/lsf` | `default`: the same for French Sign Language |
| `parametric-human/solvers/blood-flow` | `sampleBloodFlow`, `stepBloodFlow` |
| `parametric-human/solvers/dog-walk` | `planDogWalk`, `evaluateDogWalk` |
| `parametric-human/solvers/box-lift` | `planBoxLift`, `evaluateBoxLift` |
| `parametric-human/solvers/carrying` | `carriedLoad`, `planCarrying`, `evaluateCarrying`, `CARRIED`. See [Walk with a load](docs/carrying.md) |
| `parametric-human/props/carried` | `createCarriedThing`, `CARRIED_THINGS` |
| `parametric-human/solvers/cycling` | `planCycling`, `evaluateCycling` |
| `parametric-human/solvers/bike-ride` | `planBikeRide`, `evaluateBikeRide`, `riddenAt` |
| `parametric-human/solvers/bike-cloth` | `bikeMotion`. See [Skirts and long coats on a bicycle](docs/activities.md#skirts-and-long-coats-on-a-bicycle) |
| `parametric-human/solvers/bike-mount` | `planBikeMount`, `evaluateBikeMount`, `mountedAt` |
| `parametric-human/solvers/bike-walk` | `planBikeWalk`, `evaluateBikeWalk`, `pushedAt` |
| `parametric-human/props/activities` | `createDogLeash`, `createCarryBox`, `createBicycle`. See [Everyday activities](docs/activities.md) |
| `parametric-human/solvers/shivering` | `shiver`, `sampleShivering`. See [Cold](docs/cold.md#shivering) |
| `parametric-human/solvers/sweating` | `planSweating`. See [Hours of work and rest](docs/sweat.md#hours-of-work-and-rest) |
| `parametric-human/solvers/sit-to-stand` | `planSitToStand`, `evaluateSitToStandPose`. See [Chair transfers](docs/solvers.md#chair-transfers) |
| `parametric-human/solvers/foot-biomechanics` | `createFootBiomechanics`, `raiseHeels`, `sampleToes`. See [Feet that give way](docs/foot-biomechanics.md) |
| `parametric-human/solvers/packets` | `planPacketOpening`. See [Opening a packet](docs/packets.md) |
| `parametric-human/solvers/floor-postures` | `FLOOR_POSTURES`, `FLOOR_SUPPORTS`, `KNEEL_TASKS`, `FLOOR_LIMITS`, `createFloorPosture`, `floorToStand`, `standToFloor`, `prepareFloorPosture`, `prepareFloorToStand`, `prepareStandToFloor`. See [On the floor](docs/floor-postures.md) |
| `parametric-human/solvers/cloth-over` | `createClothOver`, `prepareClothOver`, `chairSolids`. See [Skirts and coats that fall over the seat](docs/sitting.md#skirts-and-coats-that-fall-over-the-seat) |
| `parametric-human/solvers/misstep` | `MISSTEP_KINDS`, `MISSTEP_LIMITS`, `planMisstep`, `evaluateMisstep`, `createMisstepActor`. See [Missteps and suitcase heel-clips](docs/misstep.md) |
| `parametric-human/solvers/transition` | `TRANSITION_JOINT_LIMITS`, `TRANSITION_PIN_SITES`, `clampSwingTwist`, `createTransitionSolver`, `minJerk`, `minJerkDerivative`, `minJerkSecondDerivative`, `swingTwistDecompose`. See [Keyframe transitions](docs/solvers.md#keyframe-transitions) |
| `parametric-human/solvers/cyclical` | `CYCLICAL_PRESETS`, `clampedMinJerkWave`, `coupleBreathPhase`, `createCyclicalDriver`, `createTriplePoleFilter`, `stepExactSpring`, `stepExactSpringQuat`, `stepExactSpringVec3`, `stepTriplePole`. See [Cyclical motion and secondary followers](docs/solvers.md#cyclical-motion-and-secondary-followers) |
| `parametric-human/mouth/aperture` | `APERTURE_PRESETS`, `aperturePose`, `createMouthAperture`, `driveMouthAperture`, `measureMouthAperture`. See [Mouth aperture frame](docs/mouth.md#mouth-aperture-frame) |
| `parametric-human/solvers/docking` | `DOCKING_SITES`, `composeSiteFrame`, `createDockingSolver`, `readSiteFrame`, `relativeSiteError`, `solveDocking`. See [Site-frame docking](docs/solvers.md#site-frame-docking) |
| `parametric-human/solvers/terrain` | `SURFACES`, `readTerrain`, `createTerrainWalk`, `createTerrainStance`. See [Uneven ground and athletic movement](docs/terrain-athletic.md) |
| `parametric-human/solvers/athletic` | `createThrow`, `createCatch`, `createJump`, `createStepDown`, `createStretch`. See [Uneven ground and athletic movement](docs/terrain-athletic.md) |
| `parametric-human/solvers/floor` | `createFloorMotion` |
| `parametric-human/solvers/lean` | `createLean` |
| `parametric-human/solvers/white-cane` | `createCaneWalk` |
| `parametric-human/props/white-cane` | `createWhiteCane` |
| `parametric-human/solvers/kiosk` | `createKioskReach` |
| `parametric-human/props/kiosk` | `createKioskProps` |
| `parametric-human/solvers/leash-walk` | `createLeashWalk`. See [a dog that lunges](docs/activities.md#a-dog-that-lunges) |
| `parametric-human/solvers/case-pull` | `createCasePull`. See [Luggage on wheels](docs/luggage.md) |
| `parametric-human/solvers/door-force` | `planDoorForce`, `evaluateDoorForce`, `sampleDoorForce`, `doorClosers`. See [heavy doors](docs/doors.md#heavy-doors) |
| `parametric-human/props/shopping-trolley` | `shoppingTrolley`, `createShoppingTrolley`, `moveAid`. See [a shopping trolley](docs/pushing.md#a-shopping-trolley) |
| `parametric-human/solvers/gate` | `createGateTap`. See [Gates and touchscreens](docs/gates-and-screens.md) |
| `parametric-human/props/gate` | `createGateProps` |
| `parametric-human/solvers/terminal` | `createScreenTouch`. See [Gates and touchscreens](docs/gates-and-screens.md#touchscreens) |
| `parametric-human/props/terminal` | `createTerminalProps` |
| `parametric-human/solvers/phone-interaction` | `createPhoneInteraction`, `samplePhoneGesture` |
| `parametric-human/physiology` | `cold`, a plugin for [cold skin](docs/cold.md), `readCold`, and `legVeinsFor`, [typical veins](docs/veins.md#typical-amounts) |
| `parametric-human/accessories/orthotics` | `orthotics`, `registerOrthotics`, `fitOrthotics`. Opt-in accessories. See [Face masks, braces, an insulin pump and an ostomy pouch](docs/orthotics.md) |
| `parametric-human/crowd` | `bakePerson`, `packPeople`, `unpackPeople`, `createCrowd`, `walkClip`, `standClip`, `crowdLevels`, `closeLevel`, `towards`, `glance`, `followTrack`, `personClips`. See [Crowds](docs/crowd.md) |
| `parametric-human/children` | `assembleChild`, `prepareChild`, `childOutfits`, `childHair`, `childGait`, `childAges`, `teenBases`, `childBase`, `drawChild`, `childRecipe`, `childStature`, `childRegion`, `statureRegions`, `survey`, `pressButton`, `measureChild`. See [Children](docs/children.md) |
| `parametric-human/children/sample` | `childAges`, `teenBases`, `childBase`, `drawChild`, `childRecipe`, `childStature`, `childRegion`, `statureRegions`. No Three.js |
| `parametric-human/babies` | `assembleBaby`, `prepareBaby`, `babyOutfits`, `babyExpressions`, `drawBaby`, `babyRecipe`, `babyLength`, `babyWeight`, `BABY_MODES`, `BABY_MONTHS`, `survey`, `fitBabyInPram`, `evaluateBabyInPram`, `fitBabyInPushchair`, `planBabyHold`, `evaluateBabyHold`, `planBabySling`, `createCarrier`, `wearCarrier`, `evaluateBabySling`. Dressed babies from 3 to 12 months |
| `parametric-human/babies/sample` | `drawBaby`, `babyRecipe`, `babyLength`, `babyWeight`, `weightAt`, `checkMonths`, `BABY_MODES`, `BABY_MONTHS`. No Three.js |
| `parametric-human/solvers/encounters` | `planHandshake`, `evaluateHandshake`, `planHandover`, `evaluateHandover`, `planGuiding`, `evaluateGuiding`. See [Two people together](docs/encounters.md) |
| `parametric-human/solvers/recovery` | `planBalanceRecovery`, `sampleBalanceRecovery`, `evaluateBalanceRecovery`. See [Trips, slips, shoves and waits](docs/recovery.md) |
| `parametric-human/solvers/obstacles` | `readObstacles`: walls, rails and furniture for a recovery. See [Walls, rails and tables](docs/recovery.md#walls-rails-and-tables) |
| `parametric-human/solvers/fall` | `planFall`, `sampleFall`, `evaluateFall`: how somebody goes down whom nothing could catch. See [Falls](docs/recovery.md#falls) |
| `parametric-human/solvers/get-up` | `planGetUp`, `sampleGetUp`, `evaluateGetUp`: from lying on the floor to a stand. See [Getting up from the floor](docs/get-up.md) |
| `parametric-human/solvers/hand-holding` | `planHandInHand`, `evaluateHandInHand`, `claspHands`. See [Hand in hand](docs/children.md#hand-in-hand) |
| `parametric-human/population` | `samplePeople`, `typicalPerson`, `percentile`, `percentileOf`, `populations`, `definePopulation`, `DIMENSIONS`, `AIDS`, `aidTables`, `aidShares`. Pure data, no Three.js |
| `parametric-human/population/countries` | `countries`: 199 populations by ISO code |
| `parametric-human/population/bodies` | `fitPerson`, `prepareFit`, `measureHuman`, `TOLERANCE`, `appearanceOf`, `piercingRates`, `piercingsOf`, `sitOnChair`, `vaccineCountries`, `vaccineScarRates` |
| `parametric-human/wardrobe/legwear` | `legwear`, `registerLegwear`. See [Legwear](docs/legwear.md) |
| `parametric-human/export` | `describeFigure`, `figureFormat`. See [Offline rendering](docs/offline.md) |
| `parametric-human/export/formats` | `rigFigure`, `bakeClip`, `rigFormat`; motions `walking`, `chairTransfer`, `phoneUse`, `gesture`, `gestureNames`, `idling`; writers `writeGLB`, `writeVRM`, `writeVRMA`, `writeUSDZ`, `writeBVH`. See [Exports](docs/exports.md) |
| `parametric-human/props/napkins` | `createNapkin`, `updateNapkin` |
| `parametric-human/solvers/napkins` | `NAPKIN_ACTIONS`, `planNapkin`. See [Napkins and tissues](docs/napkins.md) |
| `parametric-human/props/dining` | `diningObject` |
| `parametric-human/wardrobe/variety` | `wardrobeVariety`. See [Zip hoodie and belted coat](docs/wardrobe-variety.md) |
| `parametric-human/props/street` | `createStreet`, `streetWear`. See [Street props](docs/street.md) |
| `parametric-human/accessories/variety` | `variety`. See [Dress accessories](docs/variety-accessories.md) |
| `parametric-human/props/everyday` | `createEveryday`. See [Everyday props](docs/everyday.md) |
| `parametric-human/solvers/dining` | `planDining`. See [Meals](docs/dining.md) |
| `parametric-human/props/treats` | `createLollipop`, `createIceCream` |
| `parametric-human/solvers/tongue` | `createTongueMotion` |
| `parametric-human/props/objects` | `OBJECTS`, `createObjectProp` |
| `parametric-human/solvers/manipulation` | `planManipulation`. See [Handling objects](docs/manipulation.md) |
| `parametric-human/studio` | `createPhotoStudio`, `studioPresets`, `PausedRefinement`, `closeShadow`. See the [photographic studio](docs/photo-studio.md) |
| `parametric-human/props/phones` | `PHONE_MODELS`, `createPhone` |
| `parametric-human/props/aids` | `aids`, `readAid`, `createAid`, `wearAid`, `moveAid`, `strapIn`. See [Aids](docs/aids.md) |
| `parametric-human/props/umbrella` | `umbrellas`, `createUmbrella`. See [Wind, rain and umbrellas](docs/weather.md) |
| `parametric-human/solvers/weather` | `createWeather`, `createWetLook`, `createRainfall` |
| `parametric-human/solvers/rain` | `createUmbrellaHold` |
| `parametric-human/props/holds` | `createHold`, `moveHold`. See [Passengers](docs/passengers.md) |
| `parametric-human/props/luggage` | `trolleyCase`, `spinnerCase`, `createTrolleyCase`, `travelPack`, `createTravelPack`, `moveAid`. See [Queues and corridors](docs/meeting.md) |
| `parametric-human/props/vehicle` | `CAR`, `readCar`, `createCar`, `moveCar`, `E_SCOOTER`, `readEScooter`, `createEScooter`, `moveEScooter`, `createSeatbelt`, `moveSeatbelt`. See [Vehicles](docs/vehicles.md) |
| `parametric-human/solvers/driving` | `fitCarDriver`, `planDriving`, `evaluateDriving`, `planCarEntry`, `evaluateCarEntry`, `fitSeatbelt`, `checkSeatbelt` |
| `parametric-human/solvers/scooter` | `fitScooterRider`, `planScooterRide`, `evaluateScooterRide` |
| `parametric-human/solvers/queue` | `planQueue`, `closestPair`, `describeQueuer`, `createQueueActor`, `planClip`. See [Waiting in line](docs/queue.md) |
| `parametric-human/props/phone-screen` | `PHONE_APPS`, `createPhoneScreen`, `phoneKeyboard` |
| `parametric-human/wardrobe/workwear` | `workwear`, `registerWorkwear`, `fitWorkwear`. Opt-in clothes and accessories. See [Workwear](docs/workwear.md) |
| `parametric-human/body-hair` | `growHair` for hair of a plugin on the skin of an adult, `bodyHair`, `hairAreas`, `shavingAreas`, `expectAdult`. See [body hair](docs/body-hair.md) |
| `parametric-human/sweat` | `sweating`, a plugin for [sweat and wet clothes](docs/sweat.md), `readSweat`, `sweatZones`, `sweatRates` |
| `parametric-human/shaders-ahead` | `shadersAhead`, a plugin that [has the shaders ready for the first picture](docs/three.md#the-first-picture) |
| `parametric-human/sunburn` | `sunburn`, a plugin for [sunburn, tan and peeling](docs/sunburn.md), `readSunburn`, `sunClothing`, `skinAfterSun`, `erythemaDose`, `phototypeOf` |
| `parametric-human/makeup` | `makeup`, a plugin for [makeup and lip care](docs/makeup.md) on adults, `readMakeup`, `makeupProducts`, `finishes` |
| `parametric-human/mouth/dentition` | `dentition`. See [Teeth of one's own](docs/mouth.md#teeth-of-ones-own) |
| `parametric-human/mouth/braces` | `braces`, `BRACES_STAGES`. See [Braces](docs/mouth.md#braces) |
| `parametric-human/eyes/conditions` | `eyeConditions`, `redden`, `readConditions`, `SQUINT`. See [Eyes that differ](docs/optics.md#eyes-that-differ) |
| `parametric-human/tears` | `crying`, `readTears`. See [Crying](docs/tears.md) |
| `parametric-human/ears` | `earShape`, `readEars`. See [Ears](docs/ears.md) |
| `parametric-human/hands/wear` | `handDetails`. See [Worn joints and calluses](docs/hands.md#worn-joints-and-calluses) |
| `parametric-human/hair/hairline` | `babyHairs`. See [Baby hairs](docs/hair.md#baby-hairs) |
| `parametric-human/solvers/lying` | `LYING_WAYS`, `planLying`. See [Lying down](docs/lying.md) |
| `parametric-human/solvers/bed-transfer` | `planBedTransfer`. See [Getting into and out of bed](docs/bed-transfer.md) |
| `parametric-human/solvers/fixtures` | `FIXTURES`, `planFixture`. See [Bathroom fixtures](docs/fixtures.md) |
| `parametric-human/solvers/gestures-physio` | `PHYSIO_GESTURES`, `planGesture`. See [Yawns, coughs and other gestures](docs/gestures-physio.md) |
| `parametric-human/solvers/doors` | `planDoor`, `evaluateDoor`. See [Doors](docs/doors.md) |
| `parametric-human/props/doors` | `doorAt`, `readDoor`, `createDoor`. See [Doors](docs/doors.md) |
| `parametric-human/solvers/close-pose` | `planClosePose`, `prepareClosePose`, `evaluateClosePose`. See [Two people in contact](docs/close-poses.md) |
| `parametric-human/solvers/interaction-mesh` | `buildInteractionMesh`, `deformInteractionMesh`. The mesh behind close poses |
| `parametric-human/solvers/habits` | `HABITS`, `planHabit`, `prepareHabit`. See [Habits of the hands](docs/habits.md) |
| `parametric-human/solvers/desk-work` | `planDeskWork`. See [Work at a desk](docs/sitting.md#work-at-a-desk) |
| `parametric-human/solvers/lounging` | `planLounging`. See [On a sofa](docs/sitting.md#on-a-sofa) |
| `parametric-human/props/packets` | `createPacketProp`. See [Opening a packet](docs/packets.md) |
| `parametric-human/props/desk` | `createDesk`, `deskSolids`. See [Work at a desk](docs/sitting.md#work-at-a-desk) |
| `parametric-human/examples/tattoo` | `tattoo`, an optional plugin like the next one |
| `parametric-human/examples/jewellery` | `jewellery` |
| `parametric-human/solvers/arm-motion` | `planArmMotion`, `prepareArmMotion`, `createArmMotion`. See [Arms in motion](docs/solvers.md#arms-in-motion) and [wrist targets](docs/life.md#hands-that-reach) |
| `parametric-human/solvers/scapulohumeral` | `shoulderRhythm`, `armPlane`, `shoulderYield`, `clavicleDelta`, `scapulaDelta`, `SHOULDER_REST`, `SHOULDER_RAISED`, `SHOULDER_STRETCH`. No imports |
| `parametric-human/node` | `parseGLB(bytes)`, `loadHuman(path, options)`, [`loadChild(path)`](docs/children.md), `loadBaby(path)`, `verifyAsset(bytes, options)`, [`writeFigure(figure, folder)`](docs/offline.md). Pass `{ extensions: true }` for bases with extra targets |
| `parametric-human/node/adult` | `loadHuman`, `parseGLB`, `verifyAsset` |
| `parametric-human/node/figure` | `writeFigure` |
| `parametric-human/node/children` | `loadChild`. See [children](docs/children.md) |
| `parametric-human/node/babies` | `loadBaby` |
| `parametric-human/core` | `bindGarment`, `contract`, `createAssembler`, `createFamilyRegistry`, `createGazeDriver`, `createHelperDriver`, `createLibrary`, `createPoseBridge`, `cutGarment`, `defineFeature`, `definePart`, `definePlugin`, `families`, `fittedPositions`, `groundPose`, `hideCovered`, `planLevel`, `rebind`, `restingHeight`, `supportHeights`, `transferSkin`. See [modules](docs/modules.md) |
| `parametric-human/plugin` | `defineFeature`, `definePlugin` |
| `parametric-human/features/adult` | `adultFeatures`, `ageing`, `bodyFat`, `bodyHair`, `chest`, `face`, `feet`, `hairLoss`, `hands`, `mouth`, `nails`, `navel`, `optics`, `pregnancy`, `proportions`, `raisedArm`, `skin`, `swelling` |
| `parametric-human/features/skin` | `skin` |
| `parametric-human/features/optics` | `optics` |
| `parametric-human/features/mouth` | `mouth` |
| `parametric-human/features/hands` | `hands` |
| `parametric-human/features/nails` | `nails` |
| `parametric-human/features/face` | `face` |
| `parametric-human/features/ageing` | `ageing` |
| `parametric-human/features/chest` | `chest` |
| `parametric-human/features/body-fat` | `bodyFat` |
| `parametric-human/features/feet` | `feet` |
| `parametric-human/features/navel` | `navel` |
| `parametric-human/features/pregnancy` | `pregnancy` |
| `parametric-human/features/proportions` | `proportions` |
| `parametric-human/features/hair-loss` | `hairLoss` |
| `parametric-human/features/body-hair` | `bodyHair` |
| `parametric-human/features/swelling` | `swelling` |
| `parametric-human/features/sweat` | `readSweat`, `sweatRates`, `sweatZones`, `sweating` |
| `parametric-human/features/sunburn` | `erythemaDose`, `phototypeOf`, `readSunburn`, `skinAfterSun`, `sunClothing`, `sunburn` |
| `parametric-human/library/adult` | `library` |
| `parametric-human/wardrobe/basics` | `basics`. Clothes for a library of your own, as all of `wardrobe/*`. See [clothes](docs/wardrobe.md) |
| `parametric-human/wardrobe/adaptive` | `adaptive`, `registerAdaptive`. See [Dressing for a seated pose](docs/wardrobe.md#dressing-for-a-seated-pose) |
| `parametric-human/wardrobe/cultural` | `cultural`, `registerCultural`. See [Robe, tunic and shalwar](docs/wardrobe.md#robe-tunic-and-shalwar) |
| `parametric-human/wardrobe/world` | `world`, `registerWorld`. All five of the entries below. See [Dress from around the world](docs/world-dress.md) |
| `parametric-human/wardrobe/abaya` | `abaya`, `registerAbaya` |
| `parametric-human/wardrobe/kilt` | `kilt`, `registerKilt` |
| `parametric-human/wardrobe/kimono` | `kimono`, `registerKimono` |
| `parametric-human/wardrobe/sari` | `registerSari`, `sari` |
| `parametric-human/wardrobe/wheelchair-cape` | `cape`, `registerWheelchairCape` |
| `parametric-human/wardrobe/seated-folds` | `enableSeatedFolds`. See [Fit and movement](docs/wardrobe.md#fit-and-movement) |
| `parametric-human/wardrobe/styling` | `enableWardrobeStyling`. See [Styling](docs/styling.md) |
| `parametric-human/wardrobe/shirts` | `shirts` |
| `parametric-human/wardrobe/knits` | `knits` |
| `parametric-human/wardrobe/coats` | `coats` |
| `parametric-human/wardrobe/pants` | `pants` |
| `parametric-human/wardrobe/skirts` | `skirts` |
| `parametric-human/wardrobe/evening` | `evening` |
| `parametric-human/wardrobe/footwear` | `footwear`, `enableFootwearResponse`, `createFootwear`, `openShoes`. See [Open footwear](docs/open-footwear.md) |
| `parametric-human/hair/short` | `short`, `shortCatalog`. Styles for a library of your own, with their labels. See [hair](docs/hair.md) |
| `parametric-human/hair/medium` | `medium`, `mediumCatalog` |
| `parametric-human/hair/long` | `long`, `longCatalog` |
| `parametric-human/hair/updos` | `updos`, `updosCatalog` |
| `parametric-human/hair/coils` | `coils`, `coilsCatalog` |
| `parametric-human/hair/facial` | `facialHair`, `facialHairCatalog`. See [facial hair](docs/facial-hair.md) |
| `parametric-human/accessories/classic` | `classic`. Plain versions of six parts, which the other families replace with their own: spread this one first. See [accessories](docs/accessories.md) |
| `parametric-human/accessories/eyewear` | `eyewear`, `eyewearCatalog` |
| `parametric-human/accessories/headwear` | `headwear`, `headwearCatalog`, `headwearFabrics`, `headwraps`, `headwrapsCatalog`, `registerHeadwraps`. See [Hats](docs/accessories.md#hats) |
| `parametric-human/accessories/hairpieces` | `hairpieces`, `hairpiecesCatalog` |
| `parametric-human/accessories/ears` | `ears`, `earsCatalog` |
| `parametric-human/accessories/neck` | `neck`, `neckCatalog` |
| `parametric-human/accessories/wrist` | `wrist`, `wristCatalog` |
| `parametric-human/accessories/watches` | `watches`, `watchesCatalog` |
| `parametric-human/accessories/watches-digital` | `watchesDigital`, `watchesDigitalCatalog` |
| `parametric-human/accessories/watches-sport` | `watchesSport`, `watchesSportCatalog` |
| `parametric-human/accessories/watches-smart` | `watchesSmart`, `watchesSmartCatalog` |
| `parametric-human/accessories/hands` | `hands`, `handsCatalog` |
| `parametric-human/accessories/wraps` | `wraps`, `wrapsCatalog` |
| `parametric-human/accessories/carry` | `carry`, `carryCatalog` |
| `parametric-human/accessories/audio` | `audio`, `audioCatalog` |
| `parametric-human/accessories/hearing` | `hearing`, `hearingCatalog` |
| `parametric-human/accessories/piercings` | `piercings`, `piercingsCatalog` |
| `parametric-human/accessories/medical` | `castHold`, `medical`, `medicalCatalog`. See [medical accessories](docs/medical.md) |
| `parametric-human/accessories/clock` | `setWatchTime`. Sets every watch on a figure |
| `parametric-human/crowd/play` | `createCrowd`, `glance`, `towards`, `unpackPeople`. Shows people baked before, without full figures. See [crowds](docs/crowd.md) |
| `parametric-human/crowd/bake` | `bakePerson`, `closeLevel`, `crowdLevels`, `packPeople`, `personClips`, `standClip`, `walkClip`. Makes the people that the entry above shows. See [crowds](docs/crowd.md) |
| `parametric-human/teenagers` | `assembleTeenager`, `drawTeenager`, `prepareTeenager`, `teenBase`, `teenBases`, `teenGait`, `teenRecipe`. Teenagers of 13.5 to 17.9 without younger children. See [children](docs/children.md) |
| `parametric-human/population/adults` | `AIDS`, `DIMENSIONS`, `aidShares`, `aidTables`, `definePopulation`, `percentile`, `percentileOf`, `populations`, `samplePeople`, `typicalPerson`. As `parametric-human/population`, for adults alone |
| `parametric-human/population/fit` | `TOLERANCE`, `createFitter`, `measureHuman`. `createFitter({ assemble })` fits people with an assembler of your own, as `parametric-human/population/bodies` does with the usual one |
| `parametric-human/population/appearance` | `appearanceOf`. As in `parametric-human/population/bodies`, and it takes the clothes of a library of your own |
| `parametric-human/props/aids-adult` | `aids`, `createAid`, `moveAid`, `readAid`, `wearAid`. As `props/aids`, without the pram and the pushchair |
| `parametric-human/props/prams` | `aids`, `createAid`, `moveAid`, `readAid`, `strapIn`, `wearAid`. As `props/aids`, for the pram and the pushchair alone |
| `parametric-human/contract.json` | Machine-readable schema and defaults |
| `parametric-human/aid.schema.json` | JSON schema of [an aid of your own](docs/aids.md#describe-your-own) |
| `parametric-human/config.schema.json` | JSON schema of the config of [`parametric-human pack`](docs/pack.md#fields) |

See the [solver guide](docs/solvers.md) for units and conventions.

[`planHandrail`](docs/walking.md#a-hand-on-the-rail) takes a `rail` policy. Use `'hold'` for the whole flight, `'off'` to leave the rail alone, `{ from, to }` for an inclusive range of treads on that flight, counted in travel order from 1, or `'auto'` for a seeded choice. The `grip` option controls how the hand holds the rail. `body` is a function of the time that poses a figure whose body does more than walk, such as one with a crutch in the other hand.

`three` is a peer dependency. All modules except `parametric-human/node` run in browsers and Node.

## Rig

Both adult bases share the same 114-joint hierarchy. Children, teenagers and babies have it without the six elbow helpers and the two wrist helpers.

- **59 body joints.** `Root`, `pelvis`, `spine_01` to `spine_03`, `neck_01`, `head`, and on each side `clavicle`, `scapula`, `upperarm`, `lowerarm`, `hand`, `thigh`, `calf`, `foot`, `ball`, plus three phalanges for `thumb`, `index`, `middle`, `ring` and `pinky`. `ring_metacarpal` and `pinky_metacarpal` sit between the hand and the last two fingers.
- **6 shoulder helpers.** `upperarm_half_l/r` hang on the blade and carry the shoulder cap. `upperarm_twist_01_l/r` and `upperarm_twist_02_l/r` hang on the upper arm and take increasing shares of its axial roll. During strong overhead turns the cap stays closer to the blade, and the roll builds toward the elbow. All three stand at the head of the humerus. Roll counts from the middle of the range a shoulder has in that direction, so no reachable path makes the skin jump. See [shoulders](docs/shoulder.md).
- **6 elbow helpers.** `lowerarm_half_l/r` take half the bend and hold the cap over the point of the elbow. `upperarm_fold_l/r` and `lowerarm_fold_l/r` rest in the skin of the crook, each on its own limb. Once forearm and upper arm touch, they turn towards the plane between the two, and the flesh presses flat.
- **6 forearm helpers.** `lowerarm_twist_00_l/r`, `lowerarm_twist_01_l/r` and `lowerarm_twist_02_l/r` stand at the elbow and carry the skin and sleeves of the forearm, which `lowerarm` only moves. They take 0, 43 and 86 % of the turn of the palm, whether a pose puts it in the forearm or in the wrist, at 0, 46 and 92 % of the way to the wrist. What is worn at a wrist hangs on the last one. They follow on every scene update.
- **2 wrist helpers.** `hand_half_l/r` hang on `lowerarm` and carry the skin round the wrist, 12% of the forearm’s length to each side. They take half of the hand’s bend and all of its turn, and stand a little out on the curve of the bend, so the skin stays round. `blender/limbs/wrist.mjs` adds them to finished adult bases.
- **4 leg helpers.** `thigh_half_l/r` and `calf_half_l/r` carry the hip crease and knee through half the limb swing, excluding twist.
- **16 finger helpers.** `<finger>_01_half_l/r` and `<finger>_02_half_l/r` take half the rotation of their joint, including twist (`includeTwist: true`). They follow on every scene update. See [hands](docs/hands.md).
- **8 finger pads.** `<finger>_01_pad_l/r` bulge the palm side of a folded finger.
- **5 mouth joints.** `jaw` and the chain `tongue_01` to `tongue_04`. The runtime sets them from expression targets and the `tongue` pose field. See [mouth](docs/mouth.md).
- **2 gaze pivots.** `eye_l` and `eye_r` are children of `head`, centred in each eye. Local +Y points through the pupil. In the bind pose it points straight ahead.

Bone roll and A-pose angles vary by family. Capture the bind pose and apply rotations relative to it, as `createPoseBridge` does.

### Rules for external retargeting

1. For external retargeting, translate only `Root` or the figure’s `root` object. The built-in walking, chair transfer and whole-body reach solvers also move `pelvis`.
2. Apply ⅓, ⅔ and the full trunk rotation to `spine_01`, `spine_02` and `spine_03` respectively. Split head rotation relative to the chest 40% to `neck_01` and 60% to `head`.
3. After each pose change, run the function returned by `createHelperDriver(figure)`. `createPoseBridge` does this automatically.
4. Place the collarbone and blade with `shoulderGirdle(skeleton)`: `settle('left')` after turning an upper arm yourself, or `pose('left', turn)` for all three bones. Captured shoulders can drive `clavicle` and `scapula` directly. Run the helper driver afterwards in both cases.

### Head aim and eye gaze

The bridge aims after fitting the figure to its supports. Angles are in degrees. Positive yaw turns towards local +X and positive pitch looks down.

| Pose field | Behaviour |
| --- | --- |
| `gaze: [x, y, z]` | Turns the head towards a world point, then aims each eye independently. Rigs without eye pivots use head aim alone. |
| `gaze: { target, headShare }` | Scales the automatic head turn by `headShare` (0–1, default 1). |
| `gaze: { target, weight }` | `weight` (0–1) stops the eyes part way from `eyes` to the target. |
| `gaze: { target, headTarget, headWeight }` | `headWeight` (0–1) stops the head part way from `joints.head` to `headTarget`, by default the same target. |
| `gaze: { target, headOffset }` | Adds `pitch`, `yaw` and `tilt` on top of the aimed head, such as a nod. |
| `gaze: { target, eyeOffset }` | Adds `pitch` and `yaw` on top of the aimed eyes, such as a glance aside. |
| `gaze: { target, steady }` | `steady` (0–1) keeps the eyes on their line while the head turns. |
| `gaze: { target, line: { yaw, pitch }, steady }` | `line` names the sight line to keep, in the body’s frame. |
| `joints.head` or `joints.neck` | Preserves the specified pose. Only the eyes track `gaze`. |
| `eyes: { yaw, pitch }` | Sets the [line of sight](docs/optics.md#what-an-eye-looks-at) relative to the head, overriding eye tracking while leaving head aim intact. |
| `pupilSize` | Share of the visible iris that the pupil fills, as seen from the front (0.15–0.85, default 0.36 and less with [age](docs/ageing.md)). Overrides the recipe for one frame. Read `human.state.pupilSize`. |

Automatic head aim stops at 75° sideways, 40° up and 50° down. Eye rotation stops at 35° sideways, 25° up and 30° down. Eye angles are those of the line of sight. The pupil’s axis stands `contract.pose.kappa` (4.5°) further out.

[The lids slide on the turning eye](docs/optics.md#lids) at every level. The upper lid follows vertical gaze.

## Figures

Call `createPoseBridge(figure, options)` in the bind pose, before moving `root`.

| Field | Meaning |
| --- | --- |
| `root` | `Object3D` at the top of the figure |
| `bones` | Name-to-`Bone` map with `pelvis`, `spine_01` through `spine_03`, `neck_01`, `head` and, on each side, `clavicle`, `scapula`, `upperarm`, `lowerarm`, `hand`, `middle_01`, `thigh`, `calf` and `foot` |
| `lod` | `lod[0]` lists the skinned meshes measured for contact |
| `nativeHeight` | Unscaled stature in metres |
| `updateControls(entry, level)` | Optional hook before contact measurement. Its return value extends the pose state. |
| `updateOptics(entry, binocular)` | Updates lids, lashes, the tear film and pupils in place from `{ morphs, pupilSize }` and a `createGazeDriver(figure).lookAt()` result without re-running `setPose`. Leave `binocular` out and the eyes turn as the entry says. |

Options include `heightScale`, `fitSupports`, `floorY` and `seatBox`. For seated figures, `fitSupports` adjusts hip flexion by up to 24° to bring the heels to `floorY`.

The bridge returns a function `apply(entry, level)` that produces `{ height, pose, offset, gap?, gaze? }`. `gap` is the residual support gap in metres. `gaze` reports each eye’s head-relative `yaw` and `pitch` in degrees, with `reached: false` when a limit prevents convergence.

A figure from `assembleHuman` has `createPoser({ root, bones, skeleton })`: a bridge for a copy of its joints with the same fit, without skin or clothes, for solvers that try many poses.

### Pose entries

All fields are optional. `setPose` takes a complete pose each frame.

| Field | Controls |
| --- | --- |
| `root` | `x`, `y`, `z`, `yaw`, `pitch`, `roll` in the [units above](#conventions) |
| `scale` | Defaults to `nativeHeight / 1.745`. Before support fitting, the hip centre is `0.9 * scale * heightScale` above `root.y`. The bridge’s `heightScale` includes any stature preset. |
| `joints.spine` | `lean`, `twist`, `side`, and `bend`: the lower spine leans to one side while the chest stays level, positive to the left |
| `joints.clavicle_l/r` | `lift`, `protract`, in degrees on top of the shoulder rhythm. A hand solver that moves the arm later keeps them |
| `handForce: { left, right }` | Force on the hand in newtons, `[x, y, z]` in world space. The shoulder gives with it |
| `fingerForce: { left, right }` | Newtons under the fingertips by digit, `{ thumb, index, middle, ring, pinky }`. The nail beds redden and pale at the free end |
| `handRest: { left, right }` | Where a free hand of a seated figure rests: `along` the thigh from hip (0) to knee (1), `inward` towards the other leg in metres, `turn` of the fingers inwards in degrees. `on: 'left'` or `'right'` lays it on that hand, `rail: [x, y, z]` on an armrest with its front there. `planSitting` adds `held`, what the hand found on the lap, and it then lies still there while the figure breathes. Leave `held` out after a change of clothes or of the other values |
| `pockets: { left, right }` | A hand in a [pocket](docs/solvers.md#hands-in-pockets): `{ pocket, thumb, depth }`, as `createPocketHands` takes it. Call that once for the figure first |
| `dominantHand` | `'left'` or `'right'`. The blade of that arm hangs a little lower |
| `joints.head`, `joints.neck` | `pitch`, `yaw`, `tilt` |
| `joints.shoulder_l/r`, `joints.hip_l/r` | `raise`, `abduct`, `twist` |
| `joints.elbow_l/r`, `joints.knee_l/r` | `flex` |
| `joints.ankle_l/r` | `flex`, `invert` |
| `joints.pelvis` | `lean`, `twist`, `side`. The legs and chest keep their own directions. |
| `armShare: { left, right }` | Share (0–1) of the arm controls over a free hang |
| `armOffset: { left, right }` | Shoulder, elbow and wrist controls on top of the free hang, or on top of the arms’ rest when seated, kneeling or on the floor |
| `fingers: { left, right }` | [Finger joints](docs/hands.md) in degrees, such as `{ index: { mcp: 20 } }`. What you leave out hangs relaxed |
| `joints.wrist_l/r` | `flex`, `abduct`, `twist` |
| `surfaceY`, `seat` | Align the lowest measured LOD0 surface with `surfaceY`. With `seat: true`, measure the pelvis and thighs within the support footprint. `seatBox` sets a custom footprint. Free arms rest their hands on the thighs. |
| `base` | With `fitSupports` enabled, `'kneel'` adjusts knee contact and `'floor_sit'` adjusts heel contact. |
| `gaze`, `eyes`, `pupilSize` | [Head aim and eye gaze](#head-aim-and-eye-gaze) |
| `mouth: { side, swallow }` | [Chewing and swallowing](docs/mouth.md#shapes-of-the-lips-and-cheeks): the lower jaw sideways in millimetres, the larynx from 0 to 1 |
| `tongue` | [Named places](docs/mouth.md#tongue) with weights from 0 to 1, such as `{ alveolar: 1 }` |
| `blood` | [`blush`, `heat`, `pallor`, `sunburn` and the flush of `regions`](docs/skin.md#blood), each from 0 to 1 |
| `cold` | [Goose bumps, pale and dusky fingertips](docs/cold.md), from 0 to 1 or as `{ level, goosebumps, pallor, cyanosis }`, with the `cold()` plugin |
| `sweat` | [How wet skin and clothes are](docs/sweat.md), with the `sweating()` plugin |
| `sunburn: { dose, days }` | [A day in the sun](docs/sunburn.md) and the days since, with the `sunburn()` plugin |
| `makeup: { ... }` | [A look or the care of the lips](docs/makeup.md), with the `makeup()` plugin. Children and babies refuse it |
| `tears` | [`level`, `pool`, `redness` and `tracks`](docs/tears.md#the-tears-entry-of-a-pose), each from 0 to 1, and `time` in seconds, for the `crying` plugin |
| `reflex` | [The reflex](docs/fluids.md#reflexes) that `withReflex` put on the pose. Children and babies refuse it |
| `hands` | [Wrist targets](docs/life.md#share-the-figure-between-layers) for `solveHandChain`. The bridge itself does not read them. |
| `morphs`, `controls` | Per-frame expression weights and plugin inputs, respectively |

## Assembling a human

```js
import { assembleHuman } from 'parametric-human';

const human = assembleHuman(base, { hair: 'bob', wardrobe: ['jacket', 'trousers', 'shoes'] }, { fitSupports: true });
human.setPose({ surfaceY: 0 });
human.setLevel({ ms: 3, pixels: 200 });
human.dispose();
```

On a page, use `await prepareHuman(base, recipe, options)` by default. It makes the same figure in short steps between frames, of about `budget` milliseconds each (10), so the page goes on drawing; a few steps take some tenths of a second. Figures that you prepare together come one after the other, and an `AbortSignal` as `signal` stops one.

`assembleHuman` does everything in one go. That is quicker in all, but the page stands still until it is done, so keep it for Node and for pages that show nothing yet. It leaves some pictures of skin, hair and cloth to the first drawing.

Either way the page stands still for a few seconds more at the first drawing, while the browser compiles the shaders of the figure. The plugin [`shadersAhead`](docs/three.md#the-first-picture) shortens that to about one.

`base` has to be one of an adult. Children, teenagers and babies have [functions of their own](docs/children.md). `createAssembler` gives you one with [only the features and clothes that a page needs](docs/modules.md).

The third argument takes `plugins`, [`gravity`](docs/gravity.md) for adult figures, `fitSupports`, `floorY` and `seatBox`, and `library` or `registry` to override the default parts or families. A name that is neither among these nor in the table below is an error.

`base` is a `GLTFLoader` result or its scene. With the scene alone, a figure does without the clothes that were sewn for its base. Figures can share the same decoded base. Each figure adds `skeleton`, `meta`, `recipe`, `years`, `hairLoss`, `skinHex`, `state`, `level`, `detail`, `plugins`, `setPose`, `setLevel`, `setLOD`, `cost`, `atLeast`, `socket` and `dispose` to the [bridge fields](#figures). Adults also have [`chest`](docs/chest.md), with its volume, its apex points and `settle`, which lets it give way to gravity or a jolt.

| Recipe field | Meaning |
| --- | --- |
| `family`, `variant` | Must match the asset. Both default to it. |
| `build`, `stature` | Optional names from [the preset tables](#families). Omission preserves the base defaults. |
| `age` | [Years](docs/ageing.md), from 18 to 95. Refused for children. Without it the figure keeps the face of its base |
| `ageing` | How the person [differs from others of that age](docs/ageing.md): `volume`, `sag`, `lines`, `sun`, `grey`, `thinning`, `stoop` and `hands`, each from −1 to 1. `hormone`, `'estrogen'` or `'testosterone'`, sets [which course](docs/ageing.md#hormones) the face, its lines and hair loss take. The default follows the base |
| `pregnancy` | Weeks of pregnancy, from 0 to 40 (default 0), on either adult base. Changes belly, stance and, on the female base, the breasts. Refused for children and for an `age` under 18. Read `human.pregnancy`, or `pregnancyOf(skeleton)`. Clothes make room for it, and [`maternity`](docs/wardrobe.md#over-a-pregnant-belly) on a garment chooses how |
| `postpartum` | `{ weeks, striae }`: [recovery after a birth](docs/chest.md#after-birth) from week 0 to 52, with stretch marks from 0 to 1 (default 0.8), on either adult base. Refused for children, for an `age` under 18 and together with a pregnancy. Read `human.postpartum` |
| `underlayer` | [What supports the chest](docs/chest.md#support) of an adult: `none`, `bralette`, `everyday`, `sports` or `binder`. It shapes the chest and draws no garment |
| `heightScale` | Positive uniform multiplier applied after the stature preset. Without a preset, use `metres / nativeHeight` for a nominal height in metres. |
| `morphs` | Identity and resting expression weights. Per-frame `morphs` play on top of a resting expression |
| `skinHex`, `irisHex` | `#rrggbb`. Textured bases retain the underlying variation. A `skinHex` that no measured face has [moves to the nearest one that people have](docs/skin.md#traits-of-a-person), and a lighter swatch always gives a lighter person. `figure.skinHex` tells which colour is drawn. Pass your own `skinHex`, not that one, to make the same person again |
| `pupilSize` | [Resting share of the iris that the pupil fills](#head-aim-and-eye-gaze) |
| `chest` | [Shape of the chest](docs/chest.md) of an adult, on either base from flat to full: `size`, `droop`, `fullness`, `projection`, `spacing`, `splay` and `pectoral`, each from −1 to 1, and `mastectomy`, `implant` or `flap` with `left`, `right` or `both`. `print` from 0 to 1 lets the nipples show [through a thin top](docs/chest.md#through-a-thin-top) (default 0) |
| `skin` | [Freckles, moles, oil, veins, the colour of the lips, conditions, scars and other marks](docs/skin.md#traits-of-a-person), and the [tattoos](docs/skin.md#tattoos) of an adult |
| `swelling` | [Fluid under the skin](docs/veins.md#swelling) of `feet` and `hands`, each from 0 to 1 |
| `navel` | [Shape of an adult navel](docs/navel.md) with `size`, `aspect`, `depth`, `button`, `hood`, `bar`, `height` and `turn`. See `contract.navel` for ranges. Omit for the default shape or use `false` for a smooth belly |
| `restingHands` | Whole number. Gives the person [resting hands of their own](docs/hands.md#resting-hands), the same for the same number. Default: the mean hand |
| `level` | A name or a budget, see [Levels](#levels). Default `live` |
| `proportions` | Size of each [body segment](docs/anthropometry.md#segment-proportions) as a factor of the base, from 0.5 to 1.6: `{ thigh: { length: 1.06 }, hand: .95 }` |
| `nails` | [Length, shape, polish, pictures and wear](docs/hands.md#nails) of the fingernails, for all or by name: `{ length: 4, color: { all: '#e8c9bd', ring: '#7d1f2d' }, chips: .3 }` |
| `toenails` | [Length, polish and wear](docs/feet.md#toenails) of the toenails, for all or by name: `{ color: '#a3122e', length: { big: 1 } }`. Adults only |
| `feet` | [Arch, order of the toes, bunions and swelling](docs/feet.md), such as `{ arch: .3, toes: 'greek', bunion: { r: .4 } }`. Even `{}` lets the toes rest on the floor. Adults only |
| `bodyFat` | [Where the body carries its fat, and loose skin](docs/body-fat.md): `{ distribution, loose_arms, belly_fold, neck }`. Adults only |
| `glutes` | [Form of the buttocks](docs/body-fat.md#the-buttocks): `{ fullness, lift, width, fold, cleft }`, each from −1 to 1. Adults only |
| `face` | [Traits of the face](docs/anthropometry.md#hair-skin-and-faces) from −1 to 1, such as `{ nose_length: .4, jaw_width: -.3 }`. For adults, `eyes` names [a shape of the eyes](docs/anthropometry.md#eyes-and-lids) or several with strengths: `{ eyes: { almond: .7 } }` |
| `asymmetry` | `{ seed, face, shoulders, head, smile, stance, chest }`, how the left side differs from the right. Ranges in `contract.asymmetry`. Default: none |
| `speaking` | `{ jaw, lips, round, teeth, side, brows, tempo }`, how the person speaks. Give it to `planSpeech`. [Ranges](docs/speech.md#manners) in `SPEAKING`. Default: a typical speaker |
| `wardrobe`, `hair`, `facialHair`, `accessories` | [Library parts](#library) |
| `bodyHair`, `shaving` | [Hair on the body and what a razor leaves of it](docs/body-hair.md), for adults |
| `hairLoss` | [Hair lost to an illness, a treatment or a tight style](docs/hair.md#hair-loss), by name or as `{ id, strength, seed }`. Keep `seed` fixed as `strength` changes. Only `chemotherapy` takes `months` since treatment |
| `brows` | `{ color, density, sweep, strays }` of the [eyebrows](docs/optics.md#brows) |
| `pose`, `name` | First pose entry and root name |

Assembly fixes the identity before installing plugins, fitting garments or posing. `rebind` applies the base’s joint offsets and recalculates inverse binds. Unknown morphs and non-finite weights throw.

### Morph targets

Read `targets` from the asset for family-specific names. Both core families support these ranges.

| Targets | Range |
| --- | --- |
| `weight`, `muscle`, `curvy`, `height_delta` | −1 to 1. A unit of `height_delta` changes stature by 60 mm at 1.745 m. |
| `face_narrow`, `face_soft`, `muscle_upper`, `muscle_lower`, `body_fat_soft`, `abdomen_tone`, `shoulder_width` | 0 to 1 |
| Per-frame controls in `targets.expression` | 0 to 1, default 0 |

## Levels

A level says how much work a figure may take. [The guide](docs/levels.md) shows what each step buys.

| `level` | Result |
| --- | --- |
| `'crowd'`, `'live'`, `'preview'`, `'still'`, `'film'` | The same steps for everybody |
| `{ ms, pixels?, device? }` | The best steps that fit in `ms` milliseconds per frame, with the figure `pixels` tall on screen (default 1080) |
| `{ seconds }` | `preview` under 1 minute, `still` under 30, then `film` |
| Any of these with `body`, `skin`, `eyes`, `hair`, `cloth`, `trim` or `motion` | That part stays at the step you name |

| Part | Steps, light to rich |
| --- | --- |
| `body` | `coarse`, `full`, `round`, `smooth`, `displaced` |
| `skin` | `plain`, `mapped`, `layered` |
| `eyes` | `painted`, `layered`, `fine` |
| `hair` | `solid`, `cards`, `dense`, `strands` |
| `cloth` | `plain`, `woven`, `draped` |
| `trim` | `simple`, `fitted`, `fine` |
| `motion` | `joints`, `settled` |

`contract.parts` holds the smallest feature of each step in millimetres and `contract.levels` the steps of each level. The same recipe and level give the same steps on every machine, unless you pass a `device` from `measureDevice(renderer)`.

`figure.level` is `{ name, budget, parts, estimate, skipped }`. `figure.detail` holds the steps the figure was built with, and `figure.atLeast(part, step)` compares with them. `setLevel(level)` moves `body` and `motion` within what was built and `setLevel()` goes back. `setLOD(0 | 1)` switches between full and light meshes and nothing else. `cost()` counts draws, vertices and triangles per part and gives the middle one of the last five times of `setPose`. `planLevel(level, { recipe })` plans without building. `definePart(name, { steps, levels })` adds a part.

Base maps belong to `skin`. A base built with `--quality low` has none and stays `plain`. `layered` skin requires a normal map.

Subdivision adds a curved midpoint to an edge, interpolating UVs, morphs and up to four skin influences: `round` divides the curved edges of the head and neck and the long or curved ones of an adult’s bare feet, `smooth` every edge of the body once and those of the head up to twice more. Original vertices keep their indices. Hair and accessories are fitted to the subdivided skin, clothes to the plain one.

For stills, call `human.refinePaused()` after the last pose or solver update. On subdivided LOD0 it corrects midpoint drift, shades folds on physical skin and returns `true`. Otherwise it returns `false`. The operation is idempotent. Before further bone edits, clear the corrections with `setPose`.

`createStudioLights({ shadows: true })` returns a Three.js group with key, fill, rim and hemisphere lights. Enable renderer shadow mapping for the key light. Its shadow camera frames a standing adult near the origin. `rig.dispose()` detaches the group and releases shadow maps. Studio skin approximates thin-surface backlighting in WebGL. For photographs, use the [photographic studio](docs/photo-studio.md).

## Base assets

Each GLB has one skin and four meshes named `LOD0_body`, `LOD0_eyes`, `LOD1_body` and `LOD1_eyes`, with `Human_skin` and `Human_eyes` materials. LOD1 has at most 15,000 triangles including the eyes and the mouth. Textured builds add embedded PNGs, UVs and seven meshes with matching `Human_` materials (`LOD0_brows`, `LOD0_lashes`, `LOD0_teeth`, `LOD0_gums`, `LOD0_tongue`, `LOD0_throat` and `LOD1_mouth`). The second UV set of the body is a chart around the mouth.

An adult base can hold a second scene named `clothes` with garments sewn for its body, one unskinned mesh for each, such as `shirt`. The default scene doesn’t contain them, so other viewers show the bare figure. The attributes `_JOINTS`, `_WEIGHTS`, `_EDGE` and `_LIFT` and the `parts` in the extras of the mesh are for the assembler and can change with the schema. A base without this scene is complete.

For renderers that trace light, `mesh.userData.film` holds a surface’s own meshes. See [rendering offline](docs/optics.md#rendering-offline). On a garment, `mesh.userData.structured` says that canvas or padding keeps its shape, which matters when its cloth [hangs by itself](docs/offline.md#folds-in-clothes).

Read asset metadata from `scene.userData.parametricHuman`.

| Key | Value |
| --- | --- |
| `appearance` | `{ quality, resolution, assetIds, albedoReference }`. Resolution is the skin map width in pixels, zero for the map-free build |
| `schema`, `kind` | `4`, `"body"`. The assembler refuses bases with another number and says how to renew them. See [moving to 0.4](docs/moving-to-0.4.md) |
| `family`, `variant`, `stage` | Registry identity |
| `nativeHeight` | Metres |
| `targets` | `{ identity, signed, expression, pose }` for this asset. The skeleton drives the ones in `pose` |
| `jointOffsets` | Per identity target, the bind-space shift of each joint in metres |
| `statureOffsets` | Per identity target, the change in stature in metres |
| `eyes` | `{ radius, irisAngle, cornea, l, r }`, with the centres in bind space |
| `mouth` | Hinge, teeth, lip and tongue landmarks in bind space, with their `offsets` per identity target |
| `landmarks` | `{ ear_l, ear_r }`, each with a bind-space `position` and its `offsets` per identity target |
| `sockets` | `{ head }`, a fingerprint of the head bind matrix for rigid attachments |
| `dataHash` | SHA-256 of the GLB binary chunk |

See [build verification](docs/building.md#verification) for skin, material and pigment checks.

Child bases (`child_02.glb` to `child_13.glb`, and `child_15_female.glb` to `child_17_male.glb`) carry `kind: 'child'`, `age`, on the teenage ones `sex`, `outfits`, `survey` and `back`. `loadChild` and `assembleChild` read them, `loadHuman` and `assembleHuman` refuse them.

## Families

The default `families` registry includes `female` and `male`, both with a `standard` variant at 1.745 m. Use `createFamilyRegistry(definitions)` for a custom registry. Families require `stage: "adult"`. The builder also checks the age macro.

Both bases accept the same `contract.presets`.

| Field | IDs | Effect |
| --- | --- | --- |
| `build` | `athletic`, `muscular`, `lean`, `soft`, `broad` | A mix of body and facial weights |
| `stature` | `short`, `average`, `tall` | 1.58, 1.745 or 1.91 metres respectively, before `heightScale` |

Plugin recipe hooks run first. A plugin with a recipe field of its own takes it out there. Explicit `morphs` override preset weights, including zero. Unknown preset IDs throw.

`nativeHeight` includes identity offsets. A named stature scales the figure by `contract.presets.stature[id] / nativeHeight`, preserving the proportions set by `height_delta`. `state.height` reports nominal scaled height. Pose, hair and footwear affect visible bounds.

## Extension points

| To add | Use |
| --- | --- |
| Clothing | `library.wardrobe.register`, with the [garment tools](#garments) |
| Hairstyles | `library.hair.register` |
| Jewellery, glasses, hats, watches | `library.accessories.register`, on a [socket](#sockets) |
| Additional surface targets | A builder extension for new shapes or targets, and a plugin that claims them |
| Skin, make-up, facial and other visual features | A plugin that changes the materials of `figure.lod` or adds meshes |
| Animation | Any function of time that returns a pose entry. A plugin's `update` and `afterPose` can add to it. |
| Solvers | A plugin's `afterPose`, or your own code after `setPose` |
| A part of the body with recipe fields, on every figure | A [feature](docs/modules.md#write-a-feature) of `createAssembler` |
| Body families | `families.register`, with a base from the builder |

In a solver plugin, create the helper driver once in `install` and call it after the solver rotates the limbs.

```js
import { createHelperDriver, definePlugin } from 'parametric-human';
import { solveFingerGrasp } from 'parametric-human/solvers';

const rail = definePlugin({
  id: 'rail',
  install({ figure }) {
    const driveHelpers = createHelperDriver(figure);
    return {
      afterPose(state, entry) {
        solveFingerGrasp(figure.skeleton, 'left', { type: 'cylinder', radius: entry.controls?.rail ?? .02 });
        driveHelpers();
      },
    };
  },
});
```

## Library

`library.wardrobe`, `library.hair` and `library.accessories` expose `register(id, part)`, `get`, `has` and `ids`. `createLibrary({ wardrobe, hair, facialHair, accessories })` creates a separate library containing only the supplied parts, for example [one family of clothes](docs/modules.md).

```js
import { Mesh, MeshStandardMaterial, SphereGeometry } from 'three';
import { assembleHuman, library } from 'parametric-human';

library.hair.register('my_bob', {
  install({ addMesh }) {                                 // follows the head
    addMesh(new Mesh(new SphereGeometry(.12).translate(0, 1.66, -.01), new MeshStandardMaterial({ color: '#3a2318' })));
  },
});
library.accessories.register('my_stud', {
  sockets: ['ear_l', 'ear_r'],                           // the first is the default
  options: ['color'],                                    // what a recipe may set
  install({ addMesh, options: { color = 'silver' } }) {
    addMesh(new Mesh(new SphereGeometry(.003), new MeshStandardMaterial({ color, metalness: 1, roughness: .2 })));
  },
});

const human = assembleHuman(base, {
  wardrobe: ['basic_shorts', { id: 'basic_top', color: '#aa3344', sleeve: .5 }],
  hair: 'my_bob',
  accessories: ['my_stud', { id: 'my_stud', socket: 'ear_r', color: 'gold' }],
});
```

Use a part ID or `{ id, ...options }` in a recipe. Unknown IDs and options throw. `library.hair.get(id).options` lists the names that a part takes. Parts support [plugin hooks](#plugins), `families`, `targets` and `options`, the list of names that a recipe may set. Their `install` context includes the `options` of the recipe. Parts install after explicit plugins, in this order.

1. **Wardrobe.** Declare one or more `slots` from `underlayer`, `legwear`, `top`, `bottom`, `outerwear`, `feet`, `hands` and `headwear`. Duplicate slot assignments throw.
2. **Hair.** `mirror: true` combs a built-in style to the other side. Author your own against the unmorphed base. Rigid meshes follow `head` and its identity offset. Use `SkinnedMesh` for flexible styles.
3. **Accessories.** Declare supported `sockets` and author each mesh in socket coordinates. With `beneathHair: true`, a part goes on before the hair, so that long hair is styled over it, and with `beneathHair: 2` after all of those, like a scarf over a vest. On `crossbody_bag` and `messenger_bag`, [`side`](docs/accessories.md#options) selects the wearer's hip, either `left` (`l`, the default) or `right` (`r`). The strap rests on the opposite shoulder. `setWatchTime(root, time, readings)` sets every [watch](docs/accessories.md#setting-a-watch) under `root`, including custom meshes with a [`userData.setTime`](docs/accessories.md#custom-accessories) function.

| Registry | Built-in IDs |
| --- | --- |
| [Wardrobe](docs/wardrobe.md) | `basic_top`, `basic_shorts`, `long_sleeve`, `trousers`, `jacket`, `shoes`, `contrast_v_neck`, `henley`, `pique_polo`, `oxford_shirt`, `pintuck_blouse`, `camp_shirt`, `western_shirt`, `breton`, `cable_sweater`, `rib_turtleneck`, `cardigan`, `hoodie`, `varsity_sweatshirt`, `track_top`, `athletic_jersey`, `blazer`, `peacoat`, `denim_jacket`, `bomber_jacket`, `field_jacket`, `biker_jacket`, `puffer_jacket`, `jeans`, `pleated_trousers`, `chinos`, `wide_leg_trousers`, `joggers`, `cargo_pants`, `bermuda_shorts`, `track_shorts`, `pencil_skirt`, `pleated_skirt`, `a_line_skirt`, `maxi_skirt`, `wrap_dress`, `shirt_dress`, `shift_dress`, `court_sneaker`, `runner`, `derby`, `penny_loafer`, `chelsea_boot`, `hiking_boot`, `high_top`, `block_heel`, `dinner_jacket`, `dinner_trousers`, `oxford_shoes`, `evening_pump`, `seated_trousers`, `magnetic_shirt`, `easy_jacket`, `thobe`, `kurta`, `shalwar` |
| [Hair](docs/hair.md#styles) | `short`, `bob`, `ponytail`, `braid`, `bun`, `long`, `buzz`, `shaved`, `textured_crop`, `fade`, `side_part`, `pixie`, `french_bob`, `wavy_bob`, `lob`, `shag`, `shoulder_layers`, `curtain_bangs`, `long_straight`, `long_waves`, `long_layers`, `half_up`, `long_fringe`, `afro`, `short_curls`, `twist_out`, `curly_bob`, `long_curls`, `locs`, `low_ponytail`, `chignon`, `pigtails`, `twin_braids`, `side_braid` |
| [Accessories](docs/accessories.md#catalog) | `glasses`, `round_wire`, `rectangle_acetate`, `cat_eye`, `aviator`, `browline`, `bold_acetate`, `rimless`, `glasses_chain`, `beanie`, `baseball_cap`, `fedora`, `sun_hat`, `bucket_hat`, `flat_cap`, `headscarf`, `hijab`, `turban`, `kippah`, `kufi`, `headband`, `barrette`, `snap_clips`, `hair_pins`, `bandana`, `stud`, `hoop_large`, `huggie`, `pearl_drop`, `ear_cuff`, `ear_climber`, `collar`, `chain`, `pendant`, `locket`, `pearl_strand`, `choker`, `layered_chains`, `bar_necklace`, `bracelet`, `tennis_bracelet`, `chain_bracelet`, `cuff_bracelet`, `beaded_bracelet`, `dress_watch`, `watch`, `gmt_watch`, `saxon_watch`, `snow_dial_watch`, `mountain_dial_watch`, `digital_watch`, `steel_digital_watch`, `rugged_digital_watch`, `multisport_watch`, `running_watch`, `smart_watch`, `round_smart_watch`, `fitness_band`, `ring`, `signet_ring`, `solitaire_ring`, `eternity_band`, `cocktail_ring`, `dome_ring`, `knit_scarf`, `neckerchief`, `belt`, `brooch`, `lapel_pin`, `crossbody_bag`, `messenger_bag`, `document_bag`, `backpack`, `earbuds_stem`, `earbuds_pro`, `earbuds_pebble`, `headphones_aluminum`, `headphones_vintage`, `headphones_travel`, `headphones_everyday`, `hearing_aid`, `hearing_aid_classic`, `cochlear_implant`, `glucose_sensor`, `cast`, `arm_sling`, `helix_stud`, `helix_ring`, `tragus_stud`, `conch_stud`, `lobe_stud`, `nostril_stud`, `nostril_ring`, `septum_ring`, `septum_horseshoe`, `eyebrow_barbell`, `lip_stud`, `lip_ring`, `navel_barbell` |

### Sockets

`human.socket(name)` returns an `Object3D` fitted to the figure’s identity. Positions below are measured in the bind pose.

| Socket | Position | Axes at rest |
| --- | --- | --- |
| `head` | `head` joint | Figure axes |
| `neck` | 40% from `neck_01` to `head` | Figure axes |
| `ear_l/r` | Earlobe landmark | Figure axes |
| `wrist_l/r` | 94% from `lowerarm` to `hand`, on `lowerarm_twist_02`, which turns with the skin there | +Y towards the hand |
| `finger_thumb_l/r` | 55% from `thumb_02` to `thumb_03` | +Y towards the tip |
| `finger_index_l/r`, `finger_middle_l/r`, `finger_ring_l/r`, `finger_pinky_l/r` | 69 to 74% from joint `01` to `02` | +Y towards the tip |
| `chest` | Halfway from `spine_03` to `neck_01` | Figure axes |
| `waist` | `spine_01` joint | Figure axes |
| `shoulder_l/r` | `scapula` | Figure axes |
| `helix_l/r`, `tragus_l/r`, `conch_l/r`, `nostril_l/r`, `eyebrow_l/r`, `lip_l/r`, `septum`, `lip`, `navel` | `head` joint, for `navel` the `spine_01` joint. A [piercing](docs/accessories.md#piercings) finds its place on the skin from there | Figure axes |

## Plugins

```js
import { CylinderGeometry, Mesh, MeshStandardMaterial } from 'three';
import { definePlugin } from 'parametric-human/plugin';

export const hat = definePlugin({
  id: 'hat',
  families: ['female', 'male'],               // optional, default all
  stages: ['adult'],                          // optional, default ['adult']; valid: 'adult', 'child', 'baby'
  needs: [],                                  // features it builds on, such as 'skin'. Without them it throws
  targets: { identity: [], signed: [], expression: [] }, // extra names this plugin owns
  recipe(recipe) { return recipe; },          // adjust before validation
  refineEdges(base, figure) { return attributes => (a, b) => false; }, // edges of the skin to divide, adults only
  paint({ figure, recipe, tone }) { return []; }, // marks that the plugin leaves on the skin, such as `pierces.paint`
  install({ figure, recipe, meta, addMesh, own }) {
    const felt = own(new MeshStandardMaterial({ color: '#4a4038' })), shape = own(new CylinderGeometry(.09, .1, .1));
    addMesh(new Mesh(shape.translate(0, 1.8, 0), felt), { lod: [0, 1], bone: 'head' });
    return {
      update(entry) {},      // each pose, before contact is measured. May return state.
      afterPose(state, entry) {}, // each pose, after the skeleton is final
      match() {},                 // after every `update`, for a piece that takes after the skin
      follow() {},                // the chest or the seat has changed under the skeleton, after a pose or between two
      setLOD(level) {},
      dispose() {},
    };
  },
  skin({ figure, recipe, meta }) { return []; }, // patches of paint and relief on the skin of an adult
});
```

`stages` defaults to `['adult']` and accepts any non-empty subset of `'adult'`, `'child'` and `'baby'`. Assembly refuses a plugin on any stage outside its `stages` before `recipe`, `paint`, `skin`, `refineEdges` or `install` runs. Even when a plugin opts into `'child'` or `'baby'`, `skin`, `refineEdges`, `figure.reshape` and `figure.finer` remain refused on non-adult figures.

`install` runs in declaration order after `rebind` and before the first pose. `update`, `afterPose` and `setLOD` follow the same order. `dispose` runs in reverse. Register disposable resources with `own(resource)`.

`refineEdges` asks for finer, curved skin round any part of an adult, from level `live` up. Decide by the resting base, not the recipe. [Levels](docs/levels.md#in-a-plugin) has an example. Assembling a child with it throws a `RangeError`.

Figures of one base share the targets of their skin in graphics memory. The skin meshes need their `onBeforeRender`, `onAfterRender`, `onBeforeShadow` and `onAfterShadow` for that, so call the previous function from yours. Change the skin material in `install`. A material that you assign later, or give to several figures, is drawn correctly but takes about 90 MB more per figure.

`skin` returns [patches that lie in the skin](docs/chest.md#paint-and-relief-from-a-plugin): pigment, blood, relief and gloss around a named place, a landmark of the base or a frame of your own, in the pictures that marks and veins use. It needs no material of its own.

`paint` runs while the skin is made and returns the marks that a plugin leaves on it, such as those of [a piercing of your own](docs/accessories.md#piercings-of-your-own).

To change the body itself, use these in `install`:

| On the figure | Effect |
| --- | --- |
| `figure.reshape.push(function* (mesh) { … })` | Shapes the skin of this figure at every level of detail, before hair and accessories go on. The plugin has to come before those |
| `figure.finer.push({ edges, shape })` | Divides the detailed skin further where `edges(base)` says so, then calls `shape(mesh)` |
| `figure.skin?.extend(layer)` | Adds a layer to the skin shader: `{ key, uniforms, prepare, … }` with GLSL for colour, surface, coat or light. `prepare(mesh, zones, material)` may add attributes. With `over: true` it comes after the other layers |
| `figure.squint = { l: { yaw, pitch } }` | Turns one eye aside from where the person looks, in degrees |

Use `addMesh(mesh, { lod, bone, space, socket })` to attach geometry.

| Attachment | Mesh coordinates |
| --- | --- |
| `bone` | `space: 'template'` (default) applies the joint’s identity offset to a mesh authored on the unmorphed base. Use `'fitted'` for meshes placed on `fittedPositions`. |
| `socket` | Local to the named socket |
| Neither | Requires a `SkinnedMesh`. The figure binds it to its skeleton and includes LOD0 meshes in contact measurements. |

For new morphs, add names to the asset’s `targets` metadata with a [builder extension](docs/building.md#extensions). A plugin must claim each extra target through `targets` or assembly throws.

## Garments

1. Fit the garment to `fittedPositions(mesh)`, the bind-space body surface with identity applied.
2. `transferSkin(geometry, bodyMesh)` interpolates `skinIndex` and `skinWeight` from the nearest body surface.
3. `bindGarment(figure, geometry, material, { lod })` binds the garment to the figure’s skeleton.
4. `hideCovered(bodyMesh, covered)` removes triangles with all three vertices covered from the figure’s index. It returns a restore function. Leave some overlap inside cuffs, hems and collars. Subsequent garments still fit to the full surface.

For close-fitting clothes, `cutGarment(bodyMesh, cover, { thickness, ease })` replaces the first two steps. `cover(point, vertex)` gives the distance inside the pattern in metres. The hem runs where this reaches zero. `thickness` defaults to 5 mm. `ease` adds room between seams and defaults to zero. The result holds `geometry`, the coverage `depth` per body vertex and the `inset` per garment vertex.

For triangles crossing the hem, `hideCovered(bodyMesh, covered, { tuck: i => metres })` can draw the covered end inward without moving the exposed end. The [wardrobe guide](docs/wardrobe.md) covers layering and fit checks.

Options for how a garment is worn: `open` (a share from 0 to 1, `true` or `false`) on [pieces that fasten in front](docs/wardrobe.md#open-fronts), `sleeves` (`forearm`, `elbow`), `tuck` (`in`, `front`, `out`), `collar` (`up`, `down`), `cuff` (`buttoned`, `unbuttoned`) and `wear` (`0` to `1`) on [styled garments](docs/styling.md).

Allow for garment thickness plus 6 to 8 mm when solving a hand onto a clothed body.

## Solvers

Import [solvers](docs/solvers.md) from `parametric-human/solvers`. Skeletal solvers use the [joint names above](#rig). Apply the pose bridge first, then `evaluateLocomotionPose`, `evaluateSitToStandPose` or `solveWholeBodyReach`, followed by `solveHandChain` and `solveFingerGrasp` as needed. Run the helper driver last.

### Everyday movement

Each controller takes an assembled adult and an options object. Call `sample(seconds)` to pose the figure at any time from zero to `duration`, in any order. Call `dispose()` on the controller when finished. The figure stays yours. Distances are in metres.

- **Floor.** `createFloorMotion(human, { stance: 'kneel', side: 'right', pickup: true })` lowers the right knee, grasps a handle and rises. Other stances are `crouch` (default, with `heels: 'flat'` or `'raised'`) and `stoop`. With a [`pregnancy`](#assembling-a-human) the feet stand further apart and turn out, the knees go beside the belly and the trunk bends up to a fifth less. A long skirt keeps the knees together in a crouch. Omit `pickup` for the motion alone. Set `position` to the floor mark `{ x, y, z }`. Positive `yaw` turns right. For a bag with its origin on the floor and a horizontal grip along local X, copy the sampled `object.position` and `object.quaternion` to the bag. The grip centre is 0.21 m above the base and its radius is 0.012 m. Override these with `pickup: { height, radius, ahead, across }`. The last two distances are forward and towards the chosen hand. Leave 0.16 m of clear grip. An unreachable handle raises a range error. The hand takes the load at `contact` seconds. The other hand leans on its thigh, and hangs in a stoop.
- **Supported lean.** `createLean(human, { kind: 'wall', stance: 'crossed', hands: 'folded' })` rests the back against a wall. The default stance is `staggered`. `crossed` puts the weight on the left leg and the right foot across it on its toes, in front at a wall and behind at a counter or railing. Wide trousers and boots move the feet further apart. Hands can also be `relaxed` or in `pockets` on clothes with reachable pockets. Use `kind: 'counter'` with `hands: 'forearms'` or `'palms'`, or `kind: 'railing'` for palms on a flat cap. Set `height` between 0.85 and 1.15 m. Place the wall or near edge at `position` on the floor. The top extends along local +Z, with `yaw` about +Y.
- **White cane.** Pass `createProp: createWhiteCane` to `createCaneWalk` and add the controller's `prop` to the scene. The cane fits the walker unless you specify `length`. Use `technique: 'constant-contact'` to sweep along the surface and check kerbs and detectable paving, or the default `'two-point'` to tap opposite the leading foot. With `obstacle(from, to)` the cane also stops at walls, posts and rails, and the walker before them. See [white cane navigation](docs/solvers.md#white-cane-navigation) for prop variants, terrain and sample times.
- **Kiosk.** Make `props` with `createKioskProps({ mode: 'card', stance: 'wheelchair' })`, then call `createKioskReach(human, { props, height: 1.08, lateral: -0.22, forward: 0.6 })`. Add each root in the controller’s `props` array to the scene. Modes are `button`, `card`, `phone` and `watch`. The defaults are a standing adult and the right hand. Set `hand` to `'left'` to switch sides. The reader sits at the given height above the floor, with positive lateral offset to the left. A sample reports the gap to the reader and whether contact succeeded. Check `unreachable` during the contact phase before treating a tap as successful. For a tap in passing and for touchscreens, see [Gates and touchscreens](docs/gates-and-screens.md).
