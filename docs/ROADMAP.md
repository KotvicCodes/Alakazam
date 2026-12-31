# Roadmap

Systems Alakazam does not play yet, with enough design worked out that each one is
a piece of work rather than a research project. Ordered roughly by how much they
are worth.

Everything here assumes the perception model in the README: rendered DOM for
anything live, tooltips for exact figures, the `localStorage` save for slow
structural state, and dispatched pointer events for every action.

---

## ~~1. Wrinkler popping~~ (built, v1.4.4)

Wrinklers are drawn onto `#backgroundLeftCanvas`, so there is no element to select.
`src/act/wrinklers.ts` works from the layout instead, which never changes: slot `i`
of `max` always stands at the same angle around the cookie. The colour along the
body tells an ordinary wrinkler from a shiny one and from an empty slot, and the
hand cursor the game shows over a wrinkler confirms it before anything is clicked.

`src/modules/wrinklers.ts` decides when. A full set is popped once it holds what it
digests in an interval that balances empty slots against idle cookies. Shiny ones,
and any wrinkler standing next to one, are left alone. Fifty clicks on a single
wrinkler earn Wrinkler poker on the way.

**Before an ascension** everything is popped, shiny ones too, since the run would
take them with it. The planner still reads a live export before taking loans or
ascending, and a hoard that will not go away still waits for the player.

---

## ~~2. Ascension~~ (built, v1.2.0–1.2.3)

Built as `strategy/ascend.js` (the arithmetic), `act/ascend.js` (the clicks),
`data/heavenly.js` (the plan) and `modules/ascend.js` (the phase machine). On by
default.

**Prestige.** `prestige = floor((totalCookiesBakedAllTime / 1e12) ^ (1/3))`, the
game's own formula. Heavenly chips earned are the difference between the new
prestige level and the current one. Every prestige level is +1% CpS, additive.

**When.** The targets come from the wiki's
[ascension guide](https://cookieclicker.wiki.gg/wiki/Ascension_guide), one per
ascension, 365 chips for the first and 2185 for the second. Past the end of that
table it falls back to the guide's own rule of thumb: ascend when the run would
roughly double the prestige level already banked, which because prestige is a cube
root is about eight times the cookies.

**What it clicks.** `#legacyButton`, then the confirmation, then the heavenly tree
(`.crate.upgrade.heavenly` in `#ascendUpgrades`, keyed on `data-id`, with `ghosted`
marking the ones whose prerequisites are not met), then `#ascendButton`.

Two details are worth keeping written down. Every prompt the game raises confirms
through `#promptOption0`, including "Really wipe save", so `act/ascend.js` refuses
to confirm anything unless the prompt names itself: `Game.Prompt` wraps content
beginning `<id Ascend>` in a `#promptContentAscend` div, and that is the check. And
the save lags up to a minute, so the reset count from before an ascension is
remembered and nothing starts again until the save reports a higher one; otherwise
the stale save reads as a finished run and it ascends an empty one immediately.

**Permanent slots are implemented.** After shopping, the module makes a separate,
bounded pass over owned slots and reassigns improvements using a fixed preference
ranking and the current occupant’s tooltip; see item 12. This is not a dynamic
milk/production optimizer. Challenge modes are still not chosen.

---

## ~~3. Loans before ascending~~ (built, v1.2.3)

Built as `data/loans.js`, `act/loans.js` and the `loans` and `harvest` phases of
`modules/ascend.js`. The game's own achievement for it is "Debt evasion".

The three slots are `#bankLoan1`, `#bankLoan2` and `#bankLoan3`, revealed past bank
office levels 1, 3 and 4 and carrying `bankButtonOff` while already running.

| | boost | for | then | for | downpayment |
|---|---|---|---|---|---|
| 1 modest | ×1.5 | 120 min | ×0.25 | 240 min | 20% of bank |
| 2 pawnshop | ×2 | 40 s | ×0.1 | 40 min | 40% of bank |
| 3 retirement | ×1.2 | 48 h | ×0.8 | 5 days | 50% of bank |

They are taken 1, 3, 2 rather than in order: the pawnshop loan is the strongest and
by far the shortest, so going last makes the window the ascension has to fit inside
as wide as it can be. The downpayment is a share of a bank that is about to be
discarded, and spending does not reduce `cookiesEarned`, so it costs nothing that
counts toward prestige.

---

## 4. Golden cookie combos

The largest single source of cookies in the game. A combo is several multipliers
stacked at once and then clicked into.

The stack, roughly in the order it is assembled:
1. Wait for a natural production buff (Frenzy, or better, a Building Special).
2. Take the loans.
3. Cast Force the Hand of Fate for the Click Frenzy lined up in it (built, item 6).
4. Switch the dragon's auras to production ones.
5. Sell the cheap buildings for Godzamok's click bonus and buy them back (built,
   `strategy/ruin.ts` and `modules/ruin.ts`, v1.4.8). That runs all the time and not
   only in a combo, because it pays for itself without one. Sales inside the same
   ten seconds add up, so it repeats them during a Click frenzy.
6. Turn on the Golden Switch once the clicks are multiplied, and off again after
   (built, `strategy/switch.ts` and `modules/switch.ts`, v1.4.11). It is decided on
   how fast the bank fills in the first second, so it needs no model of the rest.
7. Click for the duration.

**What Alakazam already has.** Buff detection by name in `measure/live.js`, spell
casting and cost modelling in `modules/grimoire.js`, bulk selling and a guaranteed
mode restore in `act/store.js`, and Godzamok’s effect data in `data/gods.js`. The
current Pantheon module scores layouts using measured income; presets are the fallback while measurements
are unavailable.

**What it needs.** An orchestrator that sequences those.

---

## 5. Stock market tick oracle

The market advances one tick a minute, driven by the game loop, and the tick state
is written into the save. The game autosaves on roughly the same cadence.

So: observe prices, reload the page, and the game reverts to the last autosave
while you keep the knowledge of where prices went. That is a minute of genuine
foresight, repeatable.

**What it needs.** Persistence across reloads, which exists: `core/store.js` is
namespaced by `legacyId` and survives a refresh. Record each good's price and mode
before reloading, then compare after. Also needs a scheduler for the reloads and
some care about the fact that reloading also discards a minute of production.

**Deliberately not built.** Automatically reloading the player's tab is invasive,
and the payoff is small compared to knowing the trend mode outright, which
`modules/market.js` already reads from the save. If it is ever built it should be
off by default with a visible countdown before each reload.

---

## ~~6. Golden cookie prediction~~ (built, v1.4.3)

Built as `strategy/fate.ts`: the game's seeded generator and the exact order
`castSpell` draws from it. A browser test compares it with 6300 real casts across
every season, golden cookies on screen, Magic adept and inept, Dragonflight, Supreme
Intellect and a save with too few buildings for a special.

Two things it does not use yet. A golden cookie left on screen makes a backfire
likelier, which can turn a poor cast into an Elder frenzy. And natural golden cookies
are not seeded, so nothing can be said about those.

---

## ~~7. Krumblor, the cookie dragon~~ (built, v1.3.0)

Trained by sacrificing buildings, and worth doing: Radiant Appetite doubles all
production and is reachable fourteen rungs up the ladder. `Game.Reset` zeroes
`dragonLevel` and both auras on **every** ascension, not only on a hard reset, so
this is a cost paid again every run rather than a one-time investment.

`src/modules/dragon.js` climbs the ladder, keeps the best aura in the slots and
pets for drops; `src/strategy/dragon.js` scores every aura against measured income;
`src/act/dragon.js` reaches the panel, whose tab is painted on a canvas rather than
built as an element. Aura swapping mid-combo is still part of the combo sequence
above, and is the obvious next use of it.

---

## ~~8. Seasons~~ (built, v1.4.7)

`strategy/seasons.ts` picks the season and `modules/seasons.ts` clicks its biscuit:
Valentine's Day first because its hearts unlock on the spot, then Christmas for Santa
and the reindeer biscuits, Easter for the eggs, and Halloween once the run has
wrinklers. A switch costs a minute of production that grows by half each time, so it
stops at an hour. The biscuit of the running season is never clicked, because that
would cancel it.

Not covered: "Baby it's old outside", which needs a drag across the grandmas.

---

## 9. Grandmapocalypse and wrinkler farming

Progressing through the Grandmapocalypse stages unlocks wrinklers, wrath cookies
and a set of achievements, at the cost of a production penalty and hostile golden
cookies. `elderWrath` and `pledges` are in the save.

Worth doing deliberately rather than by accident: it is started from a research
upgrade, the pledge holds it back, and the Elder Covenant ends it.

The research tree is bought now, so this needed a named exception rather than an
accident of what the store scanner could see. `One mind`, `Communal brainsweep`
and `Elder Pact` are classified `skip` by name in `measure/catalog.js`, alongside
the pledge and the covenant. Every other research upgrade is an ordinary
multiplier and is bought. Lifting the exception is a one-line change, and what it
needs first is a policy: when to enter. The wrinkler module now pops what the
stages attract, so a full set pays for the production penalty.

---

## ~~10. Redeeming gift codes~~ (built, v1.3.0)

`modules/gifts.js` now does both halves of "No time like the present": it wraps a
gift, keeps the code, and redeems it once the hour the game makes you wait is up,
or once an ascension has cleared the buff early.

**The question it was waiting on** was whether writing into one of the game's own
text fields belongs in a bot whose every other action is a pointer event. It was
already answered and nobody had noticed: the achievement hunt has been typing a
bakery name since it was written. So `typeInto` moved into `src/input.js` next to
`simulateClick`, where the exception is as countable as the rule, and the fair-play
contract in the README names it.

The Import button in the clone customizer is the last thing this would have
settled, and it is still untouched.

---

## 11. Ascension challenge modes

The ascend screen has a mode selector, `#challengeModeSelector<i>`, next to the
Reincarnate button. Picking one starts the next run as Born Again or one of the
other challenge runs, which carry their own achievements.

Cheap now that `act/ascend.js` drives that screen: it is one more click in the
`shopping` phase. What it needs is a policy for which challenge to take and when,
and the run afterwards has to know it is in one, since a challenge run mostly means
Alakazam deliberately *not* doing things.

---

## ~~12. Re-picking permanent upgrade slots~~ (built, v1.3.2)

Every ascension, once the tree is bought out, `modules/ascend.js` walks the owned
slots and reassigns any it can improve. A slot is worth revisiting because what
belongs in it moves with the save: kittens multiply production by a figure that
grows with milk, milk grows with achievements, and achievements are the one thing
an ascension never takes away, so the run that just ended nearly always owns a
stronger kitten than the run that filled the slot did.

**Two things made it more than a loop.** The picker never lists a slot's own
occupant, so taking the best of what is offered would have swapped the strongest
kitten on the save out for the second strongest; what a slot is holding is read
from its own tooltip and compared by rank first. And `act/ascend.js` drops owned
crates on purpose, because clicking one reopens its picker and that once turned the
shopping pass into a loop that never reincarnated, so the reassignment pass is a
separate, bounded walk that runs only after shopping reports itself finished.

It has to happen on the ascension screen: the game offers "all the upgrades you've
purchased last playthrough", and after the reset there is no last playthrough.

---

## 13. Smaller pieces

- **Cookie chains.** A chain of golden cookies paying out increasing amounts,
  needing rapid successive clicks. The shimmer module already clicks fast enough;
  what is missing is not clicking one too early, since chain payouts scale with
  how long the chain has run.
- ~~**Sugar Frenzy.**~~ Built in `modules/lumps.ts`, v1.4.10. It costs one lump.
- **Shimmering Veil.** A late-game toggle that trades clicks for flat production.
  Right for idle play, and broken by the first click of the autoclicker.
- ~~**Milk and kittens.**~~ Built in `strategy/milestones.ts`, v1.4.12. Kittens in the
  store, Breath of Milk and Mokalsium are priced on the achievements and kittens in
  the save. Whiskerbloom, which strengthens milk as well, is not counted yet.
- **Buff totals.** `measure/buffs.js` reads how much of a buff has elapsed out of
  its pie timer, which is a fraction, so turning it into seconds needs the buff's
  total length from the caller. The tooltip states it in prose ("Cookie production
  x2 for 40 seconds!"); parsing `Game.sayTime` output would remove the need for a
  table.
- **Cookie-dunker.** Needs the big cookie to physically overlap the milk, which is
  a matter of window size rather than anything clickable.
- **Garden maturity thresholds.** Each species matures at its own age, and those
  thresholds are not readable. The garden currently confirms maturity from the
  tile tooltip, which works but costs hovers; a table would remove them.
- **Achievement id table.** The save's achievement bitfield is read as a count.
  Mapping indices to specific achievements would let Alakazam chase named ones,
  but ids shift between game versions, so it needs version gating to be safe.
