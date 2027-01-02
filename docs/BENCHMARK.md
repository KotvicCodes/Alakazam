# Benchmark

Plays whole games of the pinned Cookie Clicker on a fast clock and prints what came of
them. It runs offline in a fresh browser profile and never touches a real save.

```
npm run test:game:fetch
npm run build
npm run bench -- --hours 6 --seeds 1,2,3
```

## What it does

- The page gets its own clock, timers and random numbers before the game loads. A day of
  play takes some minutes, and a seed repeats exactly.
- Golden cookies and stock prices draw from sequences of their own, so two players on one
  seed meet the same luck. One Click frenzy can pay for hours of play, and without this a
  comparison mostly shows who was luckier.
- Every player runs in the page itself, on the same clock. The extension's own isolated
  world is covered by `npm run test:extension`.

## Options

| Option | Meaning |
| --- | --- |
| `--players` | who plays: `alakazam`, `clicker`, or `alakazam-market` and the like for Alakazam with one feature off |
| `--seeds` | which seeds, separated by commas |
| `--hours` | hours of play |
| `--from` | `early`, `middle` or `late`, or a file kept with `--keep`; a new game without it |
| `--ext` | a built extension to play instead of `dist`, to compare two versions |
| `--jobs` | how many games to play at once; each takes a processor core and half a gigabyte |
| `--keep` | a folder for the saves at the end |
| `--out` | a file that gets one line of JSON per game |
| `--profile` | show where the processor time goes |

## Reading the results

- Cookies and CpS are the geometric mean over the seeds, with the lowest and highest next to
  it. Cookies are counted from the start of the benchmark and not over the whole save.
- Single games differ by a factor of two and more even on the same seed, because a golden
  cookie lands on a different moment of the run. Use several seeds.
- The saves for `--from` are made from the game's prices and not from real play, so they
  are a place to start from and not a typical player.
