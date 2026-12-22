# IPL player profiles

[`player-metadata.json`](player-metadata.json) is the curated input for
[`build_players.py`](build_players.py). Each key is a stable eight-character
[Cricsheet Register](https://cricsheet.org/register/) identifier. The build
reads this snapshot locally. It does not fetch profiles or images.

## Sources and interpretation

- The initial country and role values came from the existing AuctionXI roster.
  [ESPNcricinfo](https://www.espncricinfo.com/cricketers), the
  [cricketdata player metadata](https://pkg.robjhyndman.com/cricketdata/reference/player_meta.html),
  [Wikidata](https://www.wikidata.org/wiki/Property:P2697) and the
  [IPL player directory](https://www.iplt20.com/sitemaps/players-0.xml)
  supplied names and helped resolve abbreviated scorecard entries. The
  Cricsheet register's `key_cricinfo` connects these records to ESPNcricinfo.
- `country` and `isForeign` reflect IPL eligibility during a player's career.
  For example, [Sunny Sohal played as an Indian batter](https://www.cricbuzz.com/cricket-series/ipl-2009/auction/players/1827).
  A later international affiliation can differ. Keep players with the same
  name separate, including [Harmeet Singh Bansal](https://www.iplt20.com/news/article/kxips-bansal-in-code-of-conduct-breach)
  and Harmeet Singh.
- `role` is one of `Batsman`, `Bowler`, `All-rounder` and
  `Wicketkeeper-Batsman`. A single auction role is used across all seasons.
  Where a profile was incomplete, individual sources such as
  [Sanjay Bangar's ICC profile](https://www.icc-cricket.com/rankings/518/sanjay-bangar)
  and [Kunal Singh Rathore's CricketArchive entry](https://cricketarchive.com/Archive/Players/2440/2440813/2440813.html)
  informed corrections.
- `image` points to a public portrait hosted by ESPNcricinfo
  (`img1.hscicdn.com`), ESPN (`a.espncdn.com`), the
  [IPL](https://www.iplt20.com/), [Cricbuzz](https://www.cricbuzz.com/),
  [Sportskeeda](https://www.sportskeeda.com/cricket),
  [CREX](https://crex.com/player/prayas-ray-barman-2WO) (`cricketvectors.akamaized.net`),
  [FanCode](https://www.fancode.com/cricket) (`d13ir53smqqeyp.cloudfront.net`),
  or the [Delhi Capitals](https://www.delhicapitals.in/players/70055-sumit-kumar-profile).
  Some teams and profile providers publish player illustrations. Local files
  in [the portrait directory](../src/portraits/README.md) take precedence.
  An empty string means no reliable portrait was found. These URLs can change
  or become unavailable. The repository stores links only. The Cricsheet
  data license does not grant rights to these portraits.

## Refreshing profiles

1. Follow the [data build instructions](../server/data/SOURCES.md) to prepare
   the new roster and compare its IDs with `player-metadata.json`.
2. Check each new player's ESPNcricinfo identifier, name, role and IPL
   affiliation. Where names overlap, confirm the player's birth date or teams.
   Preserve established playing names such as MS Dhoni and AB de Villiers.
3. Copy a player-specific HTTPS portrait URL from the corresponding profile.
   Check that it returns an image, and exclude shared silhouettes and generic
   team or article images. Leave `image` empty if the match is uncertain.
4. Save the entries in ID order, rebuild the roster and run the build's
   `--check` mode. Ratings are independent of the metadata and portrait links.
