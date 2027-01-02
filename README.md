# Alakazam
A neat browser extension which optimizes your [Cookie Clicker](https://orteil.dashnet.org/cookieclicker/) run, so even you can beat [Dragoon](https://youtube.com/@dragoon45?si=-WajyeQE3sHwMHe7) in 100% completion of the game at home

It decides what to buy, clicks golden cookies, grows the garden, trades stock, casts spells, trains the dragon and picks the moment to ascend. It does all of that through the mouse, the way you would: it never calls the game's own functions. Every part has its own switch, and the panel says what it is doing and why.

![Cookie Clicker with the Alakazam panel open, listing every automation and its status](docs/screenshot.jpg)

What is interesting inside:

- **Everything has a price in seconds.** A building is worth what it adds per second, so the game becomes one question: what pays itself back soonest? ([Autobuy strategy](#autobuy-strategy))
- **It knows what a spell will do before casting it**, because the game seeds its dice with numbers anyone can read from the save ([`fate.ts`](src/strategy/fate.ts)).
- **It shows its work.** The dragon auras and pantheon spirits are scored on what your run really earns, and the whole table is printed to the console ([Debugging](#debugging)).
- **A strict [fair-play contract](#fair-play-contract)**, with its one exception written down.

## Installation Guide
1. Download `alakazam-<version>.zip` from the [latest release](https://github.com/KotvicCodes/Alakazam/releases/latest) and unzip it into a folder you will keep
2. Navigate to "chrome://extensions/", "brave://extensions/" or the equivalent extensions page of your Chromium based browser
3. Turn on Developer mode
4. Click "Load unpacked" and select the `alakazam-<version>` folder from the zip, the one with `manifest.json` in it
5. Open Cookie Clicker and profit!

The release can be a few versions behind this page. For the newest version, clone the repository, run `npm ci` and `npm run build` using Node 22.22+ or 24.x, and select the generated `dist/` folder in step 4. Rebuild and reload the extension after source changes.

### Disclaimer
Alakazam is still in beta and not on the [Chrome Web Store](https://chromewebstore.google.com/) yet.

Also please do not sue me if your computer explodes, implodes or does something unexpected after loading this. However, as long as I've committed something recently, you can be sure my computer survived all my quality code

## Using it
A panel appears in the top right of the game. It shows what Alakazam is currently
doing and why, and every part of it can be switched off independently: the
autoclicker, buying, the garden, the pantheon, and so on. Drag it by its header,
collapse it with the button, or turn it off entirely. The toolbar popup mirrors
the same switches.

Everything Alakazam knows is also on `window.__alakazam` in the extension’s
content-script console context (see Debugging below).

## Development
Use Node **22.22+ (22.x)** or **24.x** and npm. Commit `package-lock.json` when
changing dependencies; CI installs it with `npm ci`.

```bash
npm ci
npm run typecheck            # application, test, and tooling types
npm run build                # load dist/ as the unpacked extension
npm test                     # unit harness, no browser needed
npm run format:check         # prettier
npx playwright install chromium --no-shell
npm run test:game:fetch       # pinned disposable Cookie Clicker 2.058 mirror
npm run test:integration      # game DOM tests + unpacked-extension smoke
```

All executable sources, tests, and tooling are TypeScript. The build preserves the
manifest script paths and order, wraps each entry in its own scope, and copies only
the extension assets into `dist/`. API types are shared through type-only links, so
content scripts keep their existing isolated-world loading behavior.

The unit harness loads the built content scripts in manifest order into a fake document.
The Playwright layer uses an ignored game checkout and temporary browser profiles.
The extension smoke loads a temporary unpacked copy with localhost-only matches;
production permissions remain in `manifest.json`. See [Testing](docs/TESTING.md)
for individual commands, fixtures, coverage limits, and regression ownership.

## Todo
- Golden cookie combos, which are the largest single source of cookies in the game
- Cookie-dunker, which needs the cookie to physically reach the milk

Everything else that used to be here is done, and the larger plans have moved to
[docs/ROADMAP.md](docs/ROADMAP.md).

## Debugging
Open DevTools on the game tab and select **Alakazam** in the Console’s JavaScript
context dropdown (usually showing `top`). Content scripts run in an isolated
world: `window.__alakazam` and `window.Alakazam` belong to that extension context;
`Game` belongs to the page’s `top` context. An undefined extension global in `top`
does not mean the extension failed to load. The toolbar popup has its own DevTools
context, accessible by inspecting the popup.

In the Alakazam context, inspect `window.__alakazam` or request the comparisons:

``` JavaScript
window.Alakazam.dragon.explain()    // every aura the dragon knows, scored
window.Alakazam.pantheon.explain()  // the best spirit layouts, scored
```

Both print the measured inputs alongside the table, and flag any term that is an
assumption rather than a measurement, so a ranking can be checked against what the
run actually did rather than taken on trust. They also log themselves whenever the
answer changes, so a long session leaves a trail.

For disposable game fixtures only, the following changes the game directly. Select
the page’s **top** console context to use `Game`; it is not an extension action.
``` JavaScript 
for (let i = 0; i < 50; i++) {
    const newShimmer=new Game.shimmer("golden");
}
```

---
# Game Strategy

## Fair-Play Contract
Alakazam plays the way a human physically could, and it is honest about where it
looks:
- **Act**: every action is a real dispatched pointer/mouse event (see
  `src/input.js`). It never calls `element.click()` or any Cookie Clicker JS API.
  This half of the contract is absolute.
  - *One exception, and it is in the same file.* Two of the game's own text fields
    are written to rather than clicked: the bakery name, for an achievement that
    asks for a particular one, and the gift code box, because a code cannot be
    clicked into existence. Both values are ours, the game validates what it is
    handed, and `typeInto` lives next to `simulateClick` so the exception is as
    countable as the rule.
- **Perceive**: three sources, in order of preference.
  - *Rendered DOM* for anything live: the bank, CpS, on-store prices, shimmers on
    screen, active buffs.
  - *The game's own hover tooltips* for exact per-building production and upgrade
    effects, the same numbers a player reads by hovering.
  - *The save file* that the game itself writes to `localStorage` on this origin.
    It never reads the page's `Game` object and never injects into the page.
- **Compute**: all optimization runs locally in the extension. There is no backend.

### Why the save file
Some state is simply never rendered. The garden's plot contents and seed log, the
hidden trend mode behind every stock, pantheon swap timers, grimoire magic, and
which achievements you already hold are all in the save and nowhere on screen.
Reading it also replaces most of the tooltip hovering that used to make a single
measurement pass take seconds, so Alakazam can act continuously instead of once
every couple of seconds.

The save lags: the game writes it on autosave, up to 60 seconds behind. So it is
used only for slow, structural state. Anything Alakazam spends cookies on is read
live from the DOM. Before loans or ascent, the planner reads a newly generated
Export Save through the game UI to verify the live wrinkler hoard. A valuable
hoard is popped first, and visibly defers automation until collected or explicitly
discarded for the current decision; discard consent is never saved across reloads.
Blocked checks retry after 30 seconds, or as soon as the wrinklers have been popped,
so a hoard collected by hand can take up to that long to be noticed. Confirmation still requires a fresh export unless explicitly discarded.
After a reload, unproven reset verification also retries after 30 seconds;
receiving the completed run's save clears that wait immediately.

**Your data stays yours.** The raw save string is never logged, never stored
verbatim, and never leaves your machine. Your bakery name is treated as user data.
The per-save identifier is a hash of the legacy creation time and survives seed
changes. Temporary undo records hold the original bakery name and clone genes
until the restored values reach the game save or a newer player edit supersedes
them. Clone recovery also recognizes earlier steps captured by autosave.

## Architecture
Content scripts sharing one global (`window.Alakazam`), loaded in the order
`manifest.json` lists them. Only `src/core` has to be ordered; every module
registers itself, so adding one is a file and a manifest line.

**Core**
- `src/core/savefile.js` — decodes the `localStorage` save into plain data:
  scalars, per-building records, the upgrade and achievement bitfields, and the
  garden / stock market / pantheon / grimoire sub-saves. Trust is based on structural
  and scalar invariants, not a version allowlist. `ok` means decoding/parsing
  succeeded; `stale` and `reason` flag failed sanity checks. Passing those checks
  does not prove compatibility with a new game layout; a shifted but plausible
  value can pass, so browser regressions against the pinned game remain necessary.
- `src/core/identity.js` — a stable `familyId` (`legacyId` alias), hashed from the
  selected variant key and creation timestamp, and a `runId` that also includes
  the changing seed, run start and reset count.
- `src/core/store.js` — `chrome.storage.local`, scoped to families and runs, with
  one entry per field so unrelated writes cannot overwrite one another. Also the
  bridge to the popup. Recovery-journal claims and writes go through the
  background worker (`src/background.js`).
- `src/core/status.js` / `src/background.js` — live tab-specific status, including
  paused and hidden sessions. The popup verifies the active document before reading
  its record; closed and navigating tabs discard old records.
- `src/shared/ui.js` — shared labels, defaults and accessible controls for both UIs.
- `src/core/registry.js` / `scheduler.js` — modules self-register with their own
  cadence. One frame loop and one millisecond driver run all of them, isolating
  failures and budgeting clicks.

**Perception**
- `src/parse.js` — any rendered number (suffix words, scientific, grouped digits)
  into a plain `Number`.
- `src/measure/live.js` — the hot path. Bank, CpS, prices, shimmers, buffs. Reads
  rendered text only and hovers nothing, so a full pass is sub-millisecond.
- `src/measure/catalog.js` — the cold path. Tooltip reads behind a mutex, one
  building and two upgrades per tick, and never while your real mouse is moving.
- `src/measure/buffs.js` — what is currently boosting production, by name and by
  how much of it is left. A buff renders as an icon and nothing else, so the name
  comes from its tooltip and the time left is decoded out of the pie timer's
  sprite offset.
- `src/measure/save.js` — reparses the save only when its fingerprint changes.
- `src/measure/income.js` — where the cookies come from. Samples production,
  clicking and golden cookies once a second, and recovers the lump sums that never
  pass through CpS by comparing the save's own earned total against what was on
  screen while it was earned. Both the dragon and the pantheon are chosen off this.

**Action**
- `src/input.js` — the only place clicks happen: `simulateClick`, `hoverOn/Off`.
- `src/act/store.js` — owns the store's shared buy/sell mode and 1/10/100 amount,
  and always puts it back.
- `src/act/drag.js` — the mousedown/move/up sequence the pantheon needs.
- `src/act/dragon.js` — Krumblor's panel. Its tab is painted onto a background
  canvas and hit-tested against the mouse position, so opening it means clicking
  the canvas at the tab's coordinates and then checking what appeared.
- `src/act/ascend.js` — the ascension screen. Confirms a prompt only when the
  prompt names itself in the DOM, because every confirmation in the game, up to
  and including "Really wipe save", is the same `#promptOption0`.
- `src/act/santa.js`: Santa's tab and his Evolve button.
- `src/act/wrinklers.js`: finds wrinklers on the background canvas by position and
  colour, and clicks one only once the game shows its hand cursor over it.
- `src/act/loans.js` — the bank's three loan slots, which nothing outside the
  pre-ascension sequence may touch.

**Decisions** — `src/strategy/score.js` for purchases,
`src/strategy/reserve.js` for what the bank is worth unspent, `src/strategy/ascend.js`
for prestige, `src/strategy/ruin.js` for what is cheap enough to sell to Godzamok,
`src/strategy/switch.js` for when the golden switch pays,
`src/strategy/dragon.js` for auras and `src/strategy/pantheon.js` for spirits. All pure
functions over measured data, and the last two return the terms behind every score so
the reasoning can be printed rather than trusted.

**Modules** — `src/modules/*`: autoclick, shimmers, wrinklers, seasons, purchase, lumps,
grimoire, pantheon, ruin, switch, dragon, garden, market, achievements, ascend, clones, gifts. Plus
`src/hud.js`.

## Autobuy Strategy
Buying used to be one purchase every couple of seconds, because measuring the
store meant hovering every building and every upgrade first. Now prices come from
the store faces, which are already on screen, so a decision costs nothing and
purchases run in a drain loop: buy, re-evaluate, buy again, until nothing is worth
buying or the tick's click budget runs out.

1. **Upgrades are bought as soon as they are affordable**, cheapest first. In
   Cookie Clicker they are cheap relative to their effect and mostly permanent
   multipliers, so buying them all is very close to optimal and far more
   predictable than trying to price them. Toggles, pledges and season switchers
   are classified and skipped. Their effects are still parsed out of the tooltip
   where possible, and reported, but nothing hinges on whether that worked.
2. **Buildings** are scored by payback, price over per-unit production, or by the
   milestone they lead to if that pays back sooner. `src/strategy/milestones.ts`
   prices each one as a bundle: the buildings still missing plus the upgrade they
   unlock, against the doubled output, the achievement's milk through the kittens
   you own, and the butter biscuit for a hundred of everything. Without a readable
   save it falls back to a flat discount for crossing a tier.
3. If the best building is not affordable, **wait** rather than settling for a
   worse one.

**How many to buy** is its own decision, and the largest of three rules wins:
buying one at a time is always the most efficient, so the batch size is however
many a one-at-a-time loop would have bought before something else became the
better target; a batch goes as far as the milestone it is for; and once a batch costs under a twentieth of the bank, take it, because
the elapsed time of clicking singles costs more than the ordering efficiency it
protects.

It will hold cookies back for a better building, but only for about a minute: a
building starts paying immediately. Past that it buys the best thing it can afford.

**The bank reserve.** Lucky pays 15% of the bank, capped at fifteen minutes of CpS,
so a bank that is always empty makes every one of them worthless. Rather than keep a
fixed amount back, `src/strategy/reserve.ts` prices the bank like everything else: a
banked cookie earns `0.15 x P(Lucky) / seconds between golden cookies`, up to the cap
at 6000 seconds of CpS, and less up to 42000 seconds for a Lucky that lands inside a
Frenzy. A purchase goes ahead when the production it adds beats that. Early in a run
everything does; later the reserve fills on its own and only the surplus is spent.
The spawn interval comes from the luck upgrades in the save. There is no reserve
while golden cookies are switched off, in the game or in the panel.

Buying also pauses for five seconds after each golden cookie click, because cookie
chains pay out of the bank link by link.

## What else it plays
- **Sugar lumps** — harvests on ripe, where the game guarantees the lump, rather
  than on mature, where it fails half the time. How long that takes is measured
  off the lump's own sprite rather than assumed: several upgrades and Rigidel
  shorten the ripening, and the lump falls an hour after it ripens either way, so
  a save with all of them has lost the lump by hour 21. Spends them on the four
  minigame unlocks first, then the garden's full plot, then click levels, and
  banks a hundred for the production bonus.
- **Sugar frenzy**: with the heavenly upgrade "Sugar craving", triples production for an
  hour once per run for a single lump, half an hour in and once the four minigames are
  unlocked.
- **After an ascension** — for the first five minutes of a new run the store is
  swept with the game's own "Buy all upgrades" button rather than picked through
  one upgrade at a time. A returning run buys back a whole run's worth of
  upgrades faster than anything can read them, and while everything on offer is
  trivially cheap the order hardly matters. It needs the heavenly upgrade
  "Inspired checklist", and it cannot buy the research that starts the
  grandmapocalypse: the game's own button skips the tech pool.
- **Garden** — reads the plot and seed log from the save, hunts the next reachable
  mutation and harvests anything that unlocks a seed or pays out. It grows plants on
  fertilizer and switches to wood chips, which triple mutation chances, once
  something can mutate. The parents go where as many empty tiles as possible can
  mutate, for at most half of the bank, and whatever grows in the way is uprooted.
  The slow parent goes in first and the quick one once both would ripen together.
  Crops that pay cookies are capped by the bank, so ripe ones wait for a bank that covers them, or for
  their last tick. Brown mold and crumbspore, which half the log grows from, come
  out of meddleweed: once only slow mutations are left it waits for a wild one on
  fertilizer, fills the plot with them and uproots each on its last tick. No seed is
  bought while a buff makes it dearer.
  Once every seed is unlocked it fills the full plot for its achievement and then
  sacrifices the garden, once, for ten sugar lumps and cheaper seeds. A log finished
  a second time is kept, and the plot grows wheat on clay.
- **Wrinklers**: lets a full set feed, then pops it once it holds enough to be worth
  the empty slots, and always before an ascension. Shiny ones return three times as
  much and are kept until the run ends. Also earns Wrinkler poker.
- **Seasons**: with the heavenly upgrade "Season switcher", visits Valentine's Day,
  Christmas, Easter and, on a run with wrinklers, Halloween for the upgrades hidden
  in them, and trains Santa. Then it stays in Christmas for the reindeer. Without the
  switcher it still trains Santa whenever Christmas comes round.
- **Grimoire** — models magic capacity and regeneration from the game's own
  formulas, and casts Force the Hand of Fate knowing what it will conjure. The game
  seeds every cast with the run's seed and the number of spells ever cast, both of
  which are readable, so `src/strategy/fate.ts` works the outcome out in advance.
  Click frenzy, building specials and Elder frenzy are held until a production buff
  is running; Haggler's Charm moves past anything not worth waiting for. The panel
  shows the next few fates, and `window.Alakazam.grimoire.forecast(20)` prints more.
  If a cast ever comes out differently from its prediction, it goes back to casting
  blind until the next save settles the count.
- **Pantheon** — sets up the temple and then mostly leaves it alone, because swaps
  regenerate over hours. Which three spirits is priced rather than preset: every
  layout is scored against measured production, clicking and golden cookie income,
  including the golden cookie frequency two of the most recommended spirits quietly
  cost you. Never slots Holobore, which unslots itself the moment a golden cookie is
  clicked, and Alakazam clicks every golden cookie it sees; never chases Cyclius,
  whose bonus is a sine wave and whose cycle is longer than the swap budget. If the
  dragon is wearing Supreme Intellect the whole table changes, because it promotes
  every slot a tier, and that is the one place the two minigames meet.
- **Godzamok**: with the Spirit of Ruin in the temple, every building sold adds up to
  one percent to clicking for ten seconds. So the cheap buildings are sold in full
  hundreds, or in tens where there are fewer than a hundred, and bought straight back
  each time the bonus runs out, as long as the clicks bring in at least twice what that
  costs and the bank covers it twenty times over. During a Click frenzy or Dragonflight
  it sells again and again, because sales within the same ten seconds add up. Cursors,
  grandmas and buildings with a minigame are never sold, and no sale starts within five
  seconds of your own pointer moving or clicking in the store. The pantheon knows what
  this earns and slots the spirit when it beats the others.
- **Golden switch**: with the heavenly upgrade of that name, turned on for a Click
  frenzy or Dragonflight and off again once the combo is over. It adds half to
  production, more with Residual luck, and clicks follow. Both ways cost an hour of
  production, so it first watches how fast the bank fills for a moment and only pays when the rest
  of the combo returns one and a half times that. A switch you turned on yourself is
  left alone.
- **Golden cookies** — clicked immediately. Wrath cookies are held off while a
  combo is running, so a Clot or a Ruin cannot end it. Long buffs that are not a
  combo, such as Sugar blessing, do not hold them off. One conjured by a spell cast
  from here is judged on what it is known to hold.
- **Stock market** — the save records each good's hidden trend and momentum outright,
  so Alakazam holds what climbs and sells what falls. How fast a good has to climb
  depends on the overhead, which brokers lower. A pass puts at most half of the bank
  into stock. With the panel closed it trades on the save, once per autosave, and
  offices, brokers and the loans before an ascension work then too. Switch trading
  off and it keeps reporting the signals without touching your money.
- **Ascension** — follows the wiki's ascension guide: the next prestige target
  above where the save already stands, then a fixed shopping order through the
  heavenly tree. It never
  leaves in the middle of a boost, because the cookies a running frenzy would have
  made count toward prestige and pulling the lever early throws them away.
- **Permanent upgrade slots**: reassigned at every ascension rather than filled
  once and forgotten. A slot saves the time until its upgrade could be bought again,
  so the slots hold the dearest kitten and the dearest other upgrade, then Lucky day
  and Serendipity, which double golden cookies from the start. A fifth slot takes the
  next dearest upgrade that is no kitten: cheaper kittens are soon bought again.
- **Loans** — the bank's three loans are a bad deal in an ordinary run and close
  to free immediately before an ascension, because the penalty belongs to the run
  and the run is about to end. All three are taken, the forty second one last, and
  the ascension happens inside its window. That is the "Debt evasion" achievement.
- **Clones** — the first time a You is bought, the customizer is walked to the
  look that earns "In her likeness" and then straight back to whatever the clones
  were wearing, or to a preset if they were still on the game's default. It runs
  once, in a single pass; after that the clones are yours to dress.
- **Krumblor** — trains the dragon from the egg up, every run, because the game
  resets it on every ascension. Radiant Appetite doubles all production and is
  fourteen building sacrifices up the ladder, which is a bargain even mid-run. The
  aura is not picked from a guide: every aura the dragon knows is scored against
  what this save actually earns, and the whole table goes to the console. Click
  auras and spirits are valued using measured click income; their rankings can
  change as clicking's share grows. Dragon's Fortune depends on golden cookies
  remaining on screen, while Alakazam takes them as soon as each one
  appears.
  The historical three-clicks-per-second observation came from detail-zero
  synthetic events in the reviewed mirror, not an unconditional game limit. It
  also pets the dragon for its drops, and learns which quarter of the hour
  produces which one rather than wasting the attempt.
- **Gift codes** — wraps a gift, keeps the code, and redeems it once the hour the
  game makes you wait is up, or once an ascension has cleared it. That is the
  "No time like the present" achievement, start to finish.

## Click measurements and effect guards

Normal pointer clicks carry `detail: 1` and the appropriate pressed/released button
state. Keyboard-style activation retains `detail: 0`; that path has a separate
throttle in the reviewed game. Pacing defaults to 15 clicks/second. Set
`window.Alakazam.store.setSetting('clicksPerSecond', 10)` in the extension's content
script console to change the budget (0–60); display refresh and background timer
limits may reduce actual dispatches. The budget is not a registered-rate guarantee.

Registration and income come from differences in the game's saved click/cookie
counters over its save timestamps. Until two saves exist, scoring uses the configured
rate as an explicit estimate; the HUD marks it as estimated. Measured zero stays
zero. A new run clears every click estimate, newly saved inactivity clears old combo
income, and measurements expire after 150 seconds without a recent save.

Upgrade safety uses canonical `data-id` values, independent of translated prose.
Buff headings are mapped to canonical identities using the English and French
catalog for the reviewed 2.058 game. Missing upgrade IDs suspend upgrade actions;
unknown buff identities suspend ascension and spells, with a reason in the HUD.
Dragonflight and all building specials protect ascension. Spell combos use a
separate production-multiplier policy: Dragonflight is protected but does not trigger
Force the Hand of Fate, whose Click Frenzy outcome is unavailable during that effect.
Loans retain their own ascension harvest policy; Sugar blessing is a lasting
frequency bonus rather than a protected income multiplier.

See [the verification record](docs/click-guards-verification.md) for the pinned-game
trial, test coverage, and save-lifecycle contract.

## Future Improvements
See [docs/ROADMAP.md](docs/ROADMAP.md) for remaining work, including
golden cookie combos, challenge modes, and the stock market tick
oracle. Dragon automation, gift redemption, and permanent-slot reassignment are
already implemented; the roadmap records their history.

## Save lifecycle and storage migration

The live and beta URLs select their respective save keys, even before the first
autosave. `save.stats()` exposes `revision`, `changedAt` (observation time in ms),
`savedAt` (the game's `run.lastDate`), `familyId`, `runId`, and `trusted`. Accepted
changed saves advance revision, including saves with unchanged activity counters;
unchanged polls and unreadable saves do not. Check trust before measuring.

An imported copy with the same creation timestamp and variant deliberately shares
family state. Importing another family or hard resetting selects a separate family.
Ascension changes run identity even when counters increase; reloading the same run
resumes its state. A committed ascension sequence continues across a run change
while the same family's heavenly screen is open; importing a different family clears
that sequence. Achievement progress, clone choices, lump timing, gift codes and
UI preferences belong to the family. Ascension phases, run start, spell/harvest/swap
counters, wrinkler advice and gift discovery cooldowns belong to the run. Pending
writes remain attached to their original scope through switches and failures.

The matching old seed-based `legacy:<hash>` is copied automatically into a family
baseline; untagged old run state is excluded. The original is preserved. New field
values and deletion markers take precedence over the copied baseline. Unknown
startup state is quarantined and never copied into a discovered family. Settings
use individual field entries too; the old settings object provides initial defaults.
All writers in this version, including the popup, use these entries. Writes to the
same field are last-writer-wins; `store.update()` is not a cross-tab atomic counter.

Old namespaces from earlier seeds contain no family metadata, so Alakazam cannot
safely infer their owner. To copy a namespace you have identified, select the game
page's Alakazam content-script context in DevTools and run
`await Alakazam.store.copyLegacy('0123abcd')`, substituting the old eight-character
hash. This explicitly copies missing family fields into the currently discovered
family, preserves destination values and deletions, excludes run fields, and leaves
the source intact. It does not merge arbitrary imported families automatically.

Storage errors appear in the in-page panel with **Retry saving**. The popup shows
settings failures and retries with **Refresh Data**. `await Alakazam.store.flush()`
also retries pending writes and rejects if storage still fails; `store.stats()`
reports readiness, pending entry count and the latest error.
