# IPL player data and ratings

This catalog contains modified information from [Cricsheet](https://cricsheet.org/),
available under the [Open Data Commons Attribution License 1.0](https://opendatacommons.org/licenses/by/1-0/).
The [license text](CRICSHEET-LICENSE.txt) comes from the match archive.
See [Cricsheet licensing](https://cricsheet.org/licensing/) for details.

The build joins [IPL match JSON](https://cricsheet.org/downloads/ipl_json.zip)
to the [People Register](https://cricsheet.org/register/) by Cricsheet ID.
The [metadata notes](../../scripts/PLAYER_METADATA.md) cover names, playing
roles, countries and portrait links. The ratings are AuctionXI estimates.

## Coverage

[players.json](players.json) covers all 809 distinct players in the supplied
1,243 IPL matches from 18 April 2008 to 31 May 2026. This includes named
participants and official replacements in each match's `info.players`.
Temporary substitute fielders and squad members without an appearance do
not qualify on that basis alone. The build counts 27,909 player appearances.
Super overs are excluded. Average and strike rate are null when dismissals
and balls faced, respectively, are zero.

## Peak points

The [offline build](../../scripts/build_players.py) trains a regularized
conditional logistic regression to identify the Player of the Match among
the participants. The loss compares players within each match, splits credit
for joint awards and skips games with no named winner. The 1,234 matches
with an award supply the training labels.

The model uses runs, runs above that season's pace for the balls faced,
bowler-credited wickets, runs saved against the season's economy rate,
fielding dismissals and stumpings. A stumping counts as a fielding dismissal
and can receive extra weight. A team-win feature accounts for award bias in
training. Its weight is set to zero when scoring individuals.

Each player's strongest single match by weighted score becomes their
`peak`, with the earliest appearance breaking a tie. `points` is the
rounded sum of 75 times the square root of the peak percentile (average ranks)
and 25 times the nonnegative peak divided by the highest peak. This separates
exceptional matches near the top. Overall IPL uses all match scores, with
55% from cumulative impact percentile and 45% from adjusted rate percentile
within each role. The rate divides impact by appearances plus ten.

Bowling styles are normalized from the local player metadata exports (allmeta,
squad26 and ESPN), joined by Cricsheet or Cricinfo ID. Additional checks cover
[Niraj Patel](https://www.bcci.tv/players/9de3cd7b-9768-4cfb-8e70-a6ba9dc88019/niraj-patel/stats),
[Ashutosh Sharma](https://www.cricbuzz.com/profiles/13497/ashutosh-sharma),
[Satyanarayana Raju](https://www.mumbaiindians.com/players/111155-satyanarayana-raju-profile)
and [Krish Bhagat](https://www.cricbuzz.com/profiles/1431875/krish-bhagat).
The metadata stores style labels separately from batting order predictions.

## Batting position fit

The model learns from 19,111 batting innings. The first time a batter appears
at either end of the pitch determines the batting position, even if they
never face a ball. Returning after retiring hurt retains the original position.

1. Count each player's innings by position and learn a position distribution
   for each role, including separate distributions for keepers and bowlers.
2. Add four innings distributed according to that role to each player's
   counts. This empirical Bayes estimate relies more on individual history
   as observations accumulate. A player with `stats.battingInnings` of zero
   uses the role distribution alone. The snapshot has 68 such players.
3. Divide by the number of innings reaching each position to account for
   fewer opportunities in the lower order. Give nearby positions partial
   credit with a Gaussian kernel of width one slot. Both openers share the
   same position, one step away from number three.
4. Scale each player's 11 values to a best fit of 100 and round to integers.
   `fit[0]` corresponds to opening and `fit[10]` to number 11. Values measure
   historical usage. They are neither expected runs nor win probabilities.

## Validation

[ratings.json](ratings.json) records the archive SHA-256, scoring weights,
coverage and evaluation counts. The evaluation fits on seasons through
2025 before refitting on all seasons for publication.

* Using 2026 scorecards and that season's pace, the model ranked an actual
  award recipient first in 42 of 73 games and in the top three in 61.
  This is a retrospective award check using completed matches.
* The batting-order check compares the best estimated position against each
  recorded 2026 innings, counting a hit within one slot. Compare
  `battingOrder.validation.withinOne` with `roleOnlyWithinOne` in the report.
  Both use the same profile roles. The latter ignores personal history.

## Rebuild and verify

Run from the repository root with Python 3.11. The server reads the resulting
JSON and needs no Python environment at runtime.

```sh
python -m pip install -r scripts/requirements.txt
python scripts/build_players.py --download --prepare
python scripts/build_players.py
python scripts/build_players.py --check
python -m unittest discover -s scripts -v
```

The first build command downloads the current archive and register to
`.workdata/` and writes `roster.json` and provisional ratings there.
Skip that command if the original `ipl_json.zip` and `people.csv` are
already cached. Cricsheet can revise or extend its downloads, so compare
the archive hash in the report before expecting identical results.
For new players, add entries keyed by Cricsheet ID to
[player-metadata.json](../../scripts/player-metadata.json) before building.
The build fails on missing profiles. Check mode compares the generated
catalog, training report and license against the published files without
overwriting them.
