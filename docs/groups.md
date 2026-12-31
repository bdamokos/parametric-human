# Groups in conversation

`planGroup` plans two to eight people who stand and talk. It gives each a place, makes room for whoever joins, closes the ring when somebody goes and says who looks at whom. `createGroupActor` draws a figure as one of them.

```js
import { assembleHuman } from 'parametric-human';
import { createGroupActor, describeWalker, measureOutline, planGroup, planStanding } from 'parametric-human/solvers';

const humans = [assembleHuman(bases.female), assembleHuman(bases.male), assembleHuman(bases.female, { hair: 'bob' })];
const people = humans.map((human, i) => {
  human.setPose({ surfaceY: 0 });
  return describeWalker(human, measureOutline(human), { seed: i });
});
Object.assign(people[2], { arrive: 12, from: { x: 4, z: 2 } }); // walks up and joins
const plan = planGroup({ people, relation: 'friends', duration: 60, seed: 3 });
const actors = humans.map((human, i) => createGroupActor(human, plan, i, { standing: planStanding(human, { seed: i }) }));

// Call this in your render loop.
function draw(seconds) {
  actors.forEach((pose, i) => {
    const { from, until } = plan.people[i], { root } = humans[i];
    root.visible = seconds >= from && seconds <= until;
    if (root.visible) pose(seconds);
  });
}
```

Plan once, then ask for any second in any order. Before `from` and after `until` an actor stays as it was at that second. The same people and seed give the same plan. Lengths are metres, `x` and `z` lie on the floor.

## The group

| Option | Meaning |
| --- | --- |
| `people` | From `describeWalker` or `describeRider`, so [prams, sticks, rollators and wheelchairs](meeting.md#with-a-pram-luggage-a-stick-or-a-wheelchair) belong to the ring like everybody else. Children do too. |
| `shape` | `'circle'`, `'facing'` for two, `'corner'` (at a right angle), `'side'` (side by side) or `'half'`, a half circle before a view or a wall. Leave it out and the group [finds its own](#the-shape-they-find). |
| `facing` | The side to which `corner`, `side` and `half` are open, in degrees to the left |
| `middle` | The middle of the space they share, `{ x, z }` |
| `relation` | `'close'`, `'friends'`, `'acquaintances'` or `'strangers'`, from near to far |
| `distance` | How far apart they like to stand, 0.5 to 1.4 m from hip to hip. It takes the place of what `relation` gives. |
| `noise` | Level around them in decibels. Above 60 they stand closer. |
| `obstacles` | Walls `{ from, to }` with the room on their left, and tables `{ x, z, radius }` or `{ x, z, size: [w, d], yaw }`. Add `table: true` where people stand close to it. A table at the `middle` stays there and the group stands around it. With its `height` in metres, for instance 1.1, hands come to rest on a high table now and then. |
| `clear` | Ways that stay free, `{ from, to, wide }`. One that crosses a gap between two walls is a door, and people come and go through it. |
| `passers` | People who walk past, `{ person, at, from, to }`. They go round the group. |
| `turns` | Who speaks when: `{ speaker, at, until, addressee }`. A turn without an `addressee` is for everybody. With `aside: true` the two talk beside the others, at the same time as them. Leave `turns` out and the seed decides. |
| `laughs` | Laughs that go round: `{ by, at, until }`. `by` begins. Leave out `turns` as well and the seed decides. |

A person with `arrive` and `from` walks up from there at that second. One with `leave` and `to` takes leave. One with a `distance` of their own stands that much nearer to the others or further out.

In a quiet room four friends stand 0.9 to 1.2 m from their neighbours, tall and stout people a little further out. Shoulders decide where there is little room: a ring is never so small that people touch. It widens on the side of a chair or a pram until the heads lie on one curve. Somebody much shorter gets a little more distance to the tallest, so that neither has to look up steeply. Those beside a wheelchair leave it a wider gap, so that nobody's back is in front of it.

Everybody rests on one leg, and the other foot points out further. The seed decides how, or give a person `toes: { left, right }` in degrees.

### How far apart

```js
const group = planGroup({ people, distance: .9 });
const shy = planGroup({ people: [{ ...people[0], distance: 1.3 }, ...people.slice(1)] });
```

Name the distance you want. The plan never takes one from how somebody looks or where they come from. `distance` is what two keep who face each other. In a larger ring neighbours come closer to one another, as they do in the measured rings, and shoulders set the least. Two adults with elbows at their sides need about 0.65 m.

### The shape they find

Without a `shape` people stand in a circle, or two face each other, wherever that fits. Where it doesn't, the plan tries wider circles, a corner for two or three, a half circle for three or more and two side by side, each with several open sides and a little further from the walls, and takes the one with the least wrong:

- nobody touches a wall, a table or a neighbour, or stands in a way that has to stay free,
- everybody sees the face of everybody else and has nobody behind them,
- whoever comes or goes finds a way in and out,
- the shape isn't pressed flat, and a circle has people on all its sides.

The number of people, their `relation` and `distance` and the `noise` count through the room that the shape needs: close friends in noise still fit in a circle where strangers in a quiet room open into a half circle. Side by side is more likely among people who know each other. `plan.shape` and `plan.facing` say what they found. A named shape stays, also where there is little room.

A plan takes some milliseconds in the open. Next to a door, seven or eight people with a pram and a wheelchair among them take several seconds, so plan such a group ahead.

## Coming and going

Where the ring has a wide gap, somebody who comes often just stands in it and nobody moves. Otherwise the others see them come and step aside one after the other, with real steps, before they arrive. Somebody who has the newcomer in view nods before the first step, and whoever steps aside looks at them first unless they come from behind. Where the ring is full, everybody first steps back. Now and then somebody stops behind the others for a few seconds and steps in once there is room.

A wheelchair rolls in the way it will face and comes to rest once. It slows down for a sharp corner on its way.

Nobody stops in a way that is `clear`, neither to wait for room nor to give way. Others can walk through it while people stand, come and go.

One neighbour greets the newcomer with a nod and gets a nod back. Both smile unless you give them an expression. Whoever leaves starts the exchange, takes half a step back and turns away, the face still with the others. Someone standing still with a free hand can raise it in greeting or farewell. A few seconds later the neighbours on either side of the empty place move in to close the ring.

Whoever has a place stays on it. Feet only move to make room, to arrive or to leave, each time in one go. In between, the weight goes from one leg to the other with both soles on the floor.

`plan.people[i].moves` lists the steps, `{ at, until, why }`, and `plan.late` whoever found no way in, out or past. In a narrow place, check `late` and take another seed or more room.

## Who looks where

`sampleGroup(plan, i, seconds)` answers without a figure:

| Field | Meaning |
| --- | --- |
| `x`, `z`, `yaw` | Place and turn on the floor, the turn in radians to the right |
| `speaks`, `addressed` | Whether they talk, and whether they are talked to |
| `looksAt` | The index of the person they look at, or `null` |
| `eyes`, `head` | How far the look and the head turn against the feet, `[yaw, pitch]` in degrees to the left and down |
| `trunk` | How far the shoulders follow, in degrees to the left |
| `lean`, `tilt` | How far the trunk leans forward and the head tilts to the left shoulder, in degrees |
| `bow` | How far the trunk bends to somebody who sits or is small, in degrees |
| `nod` | Downward pitch in degrees from a greeting, farewell or listener's nod, already included in `head` |

Eyes go first, then the head, then, for a look far to the side, the shoulders. The feet stay until somebody has to move anyway. Heads and shoulders keep following the talk during small steps.

Among four or more, two neighbours now and then talk aside for a few seconds. They turn head and shoulders to each other and lean in, while their feet stay with the group. The others carry on without them. `plan.asides` lists these, `{ at, until, who }`.

Whoever takes the floor sometimes moves their weight to the other leg, and sometimes a few of the others do the same a little later, never all of them. `plan.shifts[i]` lists these as `{ at, until }`. `plan.rests[i]` lists the hands on a table, `{ at, until, side }`. A hand leaves it for a gesture and before a step.

Listeners sometimes nod while looking at the speaker. `plan.responses[i]` lists each response as `{ kind, to, at, until, depth }`. The kind is `notice` when somebody sees a newcomer from afar, `hello`, `goodbye` or `listen`, `to` is the index of the other person, the times are in seconds and the depth is in degrees. During a pause, even after the last turn, people look away and back to the others.

Each listener leans in a little or back, tilts the head and settles anew every few seconds. `plan.leans[i]` lists the settling. A double in a crowd turns head and shoulders but doesn't lean.

After a laugh begins, the others join one by one, some aloud and some with a smile only. Shoulders shake, trunk and head bend forward, and the smile stays a little longer than the laugh. `plan.laughs[i]` lists `{ at, until, share }` with a `share` from 0 to 1. The [face](facial-expression.md) and the breath come from `belly_laugh`.

What their hands do comes from [`planStanding`](life.md): arms crossed, hands clasped, a hand in a pocket or on the strap of a bag. Pass it as `standing` with `uses: 1` for one such habit or `uses: 2` for two in turn, each kept for about half a minute. Before a gesture they come out of a pocket or from behind the back.

## Words and gestures

Give the group and the [conversation](conversation.md) the same turns. Mouths come from the [speech](speech.md) plan.

```js
import { planConversation, planSpeech, readSpeech, sampleViseme } from 'parametric-human/solvers';

const speech = planSpeech(readSpeech('We took the early train this morning.', { format: 'text', language: 'en', duration: 2.4 }));
const turns = [{ speaker: 0, at: 1, until: 3.4 }], pair = planGroup({ people: people.slice(0, 2), turns });
const talk = planConversation({ participants: [{ id: 'anna' }, { id: 'ben' }], turns: [{ speaker: 'anna', at: 1, speech }] });
const anna = createGroupActor(humans[0], pair, 0, { conversation: { plan: talk, id: 'anna' } });

const speak = seconds => anna(seconds, { face: { expressions: sampleViseme(speech, seconds - 1).morphs } });
```

The group decides where they look, the conversation adds gestures and nods. Through a small step the hands go on. They come down before a walk, and a hand on a wheel, a handle or a stick stays there.

The path of an arm is worked out when it is first drawn away from rest. That takes about half as long as the hands stay up. In a live scene, let it be done ahead with `await anna.prepare()`.

## A crowd of them

`plan.people` are tracks like those of a queue, so [`followTrack`](meeting.md#draw-hundreds-of-them) moves members of a crowd along them and turns their heads and shoulders to whoever is looked at. A figure and its double do the same at every second, so one can take over from the other.

## Sources

People who talk together keep a space between them that each can reach and look into, and turn their lower bodies towards it. Adam Kendon called this an F-formation in *Conducting Interaction* (1990).

| What | Value | From |
| --- | --- | --- |
| From the middle to the hips | 0.44, 0.44, 0.54, 0.61, 0.66, 0.67 and 0.93 m for 1 to 7 people, as friends | [Hedayati et al. 2020](https://arxiv.org/abs/2008.07668), from the SALSA recordings of a party. Taken as 72 dB, which is chosen like the 1 m for eight. |
| Noise | 1 cm less radius, so 2 cm less between two, for each decibel | [Miles et al. 2023](https://doi.org/10.1038/s41598-023-47396-y). Chosen: it holds from 60 dB on, so a quiet ring is 12 cm wider than at the party. |
| `distance` | 0.5 to 1.4 m | [Sorokowska et al. 2017](https://doi.org/10.1177/0022022117698039) asked 8,943 people in 42 countries. The averages of the countries go [from about 40 cm for somebody close to about 140 cm for a stranger](https://www.bps.org.uk/research-digest/youre-my-space-how-preferred-interpersonal-distance-varies-across-world). The lower end is where bodies begin to touch. |
| Relation | Friends stand closer than strangers | [Willis 1966](https://doi.org/10.3758/BF03328362) for the order. The factors 0.85, 1, 1.12 and 1.25 are chosen. |
| Listeners look over to the next speaker | Six in ten before the turn ends | [Holler and Kendrick 2015](https://doi.org/10.3389/fpsyg.2015.00098) |
| Listeners look at the speaker, speakers at the one they talk to | In a group about 65% and 48% of the time, in a pair 80% and 56% | [Vertegaal et al. 2001](https://doi.org/10.1145/365024.365119) measured 62% and 40% in groups. The shares for a pair are chosen. |
| Head starts after the eyes | 55 ms | [Eye–head coordination](ocular-gaze.md) |
| Head takes this part of a look aside | 69% | [Stiefelhagen and Zhu 2002](https://doi.org/10.1145/506443.506634) |
| Shoulders follow | From 30° on, a quarter of a second later | Chosen |
| Two talk aside | Among four or more | One conversation rarely holds more than about four ([Dunbar et al. 1995](https://doi.org/10.1007/BF02912493)). How often and how long is chosen. |
| Feet stay with the group meanwhile | Shoulders turn half of the way to the other | [Schegloff 1998](https://conversationanalysis.org/mp-files/body-torque.pdf): the lower body is the home to which head and trunk come back. The half is chosen. |
| Weight moves to the other leg as a turn begins | For 27% of the turns, within 2.5 s | [Cassell et al. 2001](https://aclanthology.org/P01-1016/). That four in ten spread to others, one or two seconds apart, is chosen. |
| Others join in a laugh | Half a second after it began, 0.2 to 0.8 s | [Truong and Trouvain 2012](https://www.isca-archive.org/interspeech_2012/truong12b_interspeech.html). The range is chosen. |
| Laughs that go round | About five in ten minutes | [Vettin and Todt 2004](https://doi.org/10.1023/B:JONB.0000023654.73558.72) counted as many laughs among close friends, as [a later study](https://doi.org/10.3389/fcomm.2022.909913) quotes. That others join in each of them is chosen. |
| One step aside | At most 30 cm before the feet close again | Chosen |
| Lean of a listener, tilt of the head | Up to 5° around a slight forward lean, up to 12° | Chosen |
| Bend to somebody lower | 0.3° for each degree beyond 6° that they look down, up to 6° | Chosen |
| Feet point out | 2 to 9° for the leg that carries, 10 to 26° for the other | Chosen around the 14° between both feet of [McIlroy and Maki 1997](https://doi.org/10.1016/S0268-0033%2896%2900040-X), wider for the free foot |
| Newcomers who take a gap as it is | 6 of 10, where it is wide enough | Chosen |
| How uneven the ring stays | Gaps up to a third wider or narrower than an equal share, less from five people on | Chosen |
| Two face to face | At least 0.8 m from hip to hip as friends at a party, 1.04 m in quiet | Chosen just beyond the close half of personal distance, 0.76 m in Hall 1966 |
| Somebody who comes is noticed | 3.6 m from the ring | The end of social distance in Hall 1966 |
| A look and a nod before anybody makes room | At least 0.7 s before the first step, or as soon as the newcomer appears | That greetings begin with a look and a nod from afar: Kendon and Ferber, *A description of some human greetings* (1973). The time is chosen. |
| When a circle gives way to another shape | Once the ring is pressed in by 10 cm on average, or something above is wrong | Chosen |
| Corner, half circle, side by side in this order | For two or three, three or more, two | Chosen |
| A wheelchair turns on its way | At most about 90° a second | Chosen |
