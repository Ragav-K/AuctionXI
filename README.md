# AuctionXI

A live IPL auction for friends, built with React, TypeScript, Vite, Express, MongoDB and Socket.IO. The host chooses players and controls sales. Each owner bids from their own phone or browser tab and can set a lineup during the auction.

## Run locally

Use Node.js 22 and a MongoDB database. Install both packages from the repository root.

```sh
npm ci
npm --prefix server ci
```

Put the database connection and backend port in `server/.env`.

```dotenv
MONGO_URI=your_mongodb_connection_string
PORT=4000
```

In two terminals run `npm --prefix server run dev` and `npm run dev`. Open [AuctionXI](http://localhost:3000). The client defaults to `http://localhost:4000`. Override `VITE_API_URL` and `VITE_SOCKET_URL` in the root `.env` for a different backend. When testing from a phone, use addresses reachable from that phone. Keep credentials out of the client and version control.

## Host an auction

1. Choose a team limit or enable **No team limit**. Teams can join until the first round. The catalogue is finite even in unlimited rooms, so enough competing teams can exhaust a role before everyone fills their squad.
2. Set the purse, squad size, overseas limit and role counts. The first wicketkeeper occupies a dedicated slot. Extra keepers count as batsmen. Set the ranking mode before starting.
3. Send owners the six-character room code and any optional password. Joining requires a unique team name and colour. The host can remove a team in the lobby or standings by confirming twice. This revokes the team's sessions and releases all its players. Removing the leading bidder resets that round to its base price.
4. Search **Players**, choose any role and select a profile. Prices use crores, with precision to one lakh. The minimum base is ₹0.01 Cr. The minimum raise is ₹0.10 Cr. The server checks budget, role and overseas limits.
5. Timed rounds close 30 seconds after the last bid. Hosts can close early or choose manual rounds at setup. Players with no bids remain available. Between rounds, the host can finish sales. They also close when no team can make a legal purchase.

When secret bidding is enabled (default), at 10% of the starting purse (₹10 Cr for ₹100 Cr), the first public bid at or above the threshold opens **Secret bidding**. Each eligible owner, including the leader, can submit one higher amount in whole lakhs or pass. The public bid stays binding. The highest amount wins, with only tied leaders eligible for a fresh 15-second round above the tied price. Repeat for further ties. If no one raises in a tie-break, draw randomly among those leaders at their tied price. The initial phase lasts up to 30 seconds even in manual rooms and ends as soon as all eligible teams respond.

## Trade players

When the last sale fills every eligible squad, the room opens **Trades** automatically. Trading requires at least two eligible teams. A room that ends with incomplete squads skips this step.

1. Choose a partner, a player to give and a player to receive. The preview shows your score with the incoming player in the outgoing player's position. Swaps must preserve both squads' roles, wicketkeeper and overseas limits.
2. Send the offer. Only the two owners see it. You can withdraw a pending offer, and the recipient can decline or accept. Each team can have up to ten outgoing offers at once.
3. Acceptance immediately swaps both players, including their lineup positions. The original purchase prices stay with the players and neither purse changes. The server updates scores and expires conflicting offers. Everyone can see the latest 50 completed swaps in Standings.
4. Select **Finish trading** to opt out and expire your open offers. This is final. When fewer than two teams are still trading, the room advances to final rankings or lineup review. The auctioneer can also **Close trading** for everyone, for example if an owner disconnects.

## Play and rank

Choose Best IPL match (AI Peak, default) or Overall IPL. Overall ranks AI impact within roles, weighting cumulative impact at 55% and impact divided by matches plus ten at 45%. In Players the host can review the suggested available player based on eligible teams, open positions and AI ratings. The player hints switch controls batting and bowling guidance.

Owners can edit their lineup from **My squad** or their own row in **Standings** during bidding, trading and lineup review, including after opting out while trading is still open. Choosing an occupied position swaps the players. New purchases fill the first empty position and continue until every squad position is filled. A trade replaces the outgoing player in their current position when accepted. Auto-pick finds the highest scoring assignment from the entire squad.

- **Total points** adds each purchased player’s rating. This is the default. Lineups lock automatically when final results appear.
- **Lineup fit** scores all positions in new rooms, using the squad size. Keep the first two openers and scale the remaining batting positions across the IPL order. Each occupied position earns rating × (0.5 + 0.5 × fit / 100). The host locks rankings after review.

Teams with the same score in the selected mode share a rank. All eligible teams tied for first are joint winners. If two teams share first, the next team places third. The final standings show every rank, total points and each squad. Lineup rooms also show the position-adjusted score.

## Data and photos

[The player pool](server/data/players.json) includes 809 players in 1,243 [Cricsheet IPL matches](https://cricsheet.org/downloads/) from 2008 through 31 May 2026. Players with no IPL appearance are excluded. This project contains modified Cricsheet data under [ODC-By 1.0](https://opendatacommons.org/licenses/by/1-0/).

The offline model learns from Player of the Match awards, evaluates each individual performance and ranks players by their strongest match. Batting-order fit learns from historical positions and role distributions. For players who never batted it uses their role. No AI service or API key is needed. See [training, validation and refresh steps](server/data/SOURCES.md) and [profile sources and photo updates](scripts/PLAYER_METADATA.md). The site uses initials if a portrait is missing or fails to load. Third-party photo rights remain with the respective owners.

To replace a player image locally, [add a portrait file](src/portraits/README.md) and rebuild the frontend. There is no need to retrain the model.

## Room access and deployment

Creating an auction gives the auctioneer a private host code starting with `HOST-`. Copy it from the private code dialog or reopen it with the key icon in the room header. On another device, open **Continue auction** and enter the full code to resume hosting at the current stage. Both devices retain control. Keep this code private and share only the six-character room code with new teams.

Each new team gets its own private team code when it joins. The same key icon and **Continue auction** option restore the team's purchases and lineup without taking a new slot. Anyone with the team code can act as that team. Closing a tab does not pause the auction or invalidate a saved code. Removing a team invalidates its code and sessions.

The room lookup returns taken team names and colours after password verification. The join screen refreshes this list while owners choose a name. Creating or joining issues a private token scoped to a room and role. That tab can reconnect after a refresh. Exit offers a return link until the tab closes or the user enters another room. Use fresh rooms for the new catalogue. Older authenticated rooms preserve their original player IDs and pool.

Deploy the client and server together. The live event queue and timers are local to the backend process. Run a single server instance unless you add distributed coordination. The server sends the catalogue on room entry and then broadcasts auction and squad changes.

## Checks

```sh
npm run lint
npm test
npm --prefix server test
npm run build
```

Tests use in-memory room storage and real Mongoose schemas. The [optional data build](server/data/SOURCES.md) has separate Python tests. The application runs directly from the generated JSON.
