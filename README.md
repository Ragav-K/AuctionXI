# AuctionXI

A multiplayer cricket auction platform. Create or join an auction room, bid in real time on IPL players, and build your dream XI.

## Features

- **Auction rooms:** an auctioneer creates a room and players join with a code
- **Real-time bidding:** live bids, countdowns and results over Socket.IO
- **Squad building:** track your purchased players on your own squad card
- **Leaderboard:** compare teams as the auction progresses
- **Team customisation:** pick your team colour
- **Player dataset:** built-in IPL players dataset (`IPL Players Dataset.json`)

## Tech Stack

| Layer | Technology |
|-------|------------|
| Frontend | React, TypeScript, Vite |
| State | Zustand (`src/store`) |
| Backend | Node.js, Express |
| Real-time | Socket.IO |
| Database | MongoDB (Mongoose) |
| Hosting | Vercel (frontend) |

## Project Structure

```
AuctionXI/
├── src/        # React frontend (components, store, hooks, services)
├── server/     # Express + Socket.IO backend (routes, controllers, models, sockets)
└── IPL Players Dataset.json
```

## Getting Started

### Prerequisites
- Node.js 22 (tested with 22.17)
- A MongoDB database (local or Atlas)

### Setup

1. Install dependencies:
   ```bash
   npm install
   cd server && npm install
   ```
2. Put the database connection and backend port in `server/.env`. Put the two Vite URLs in the project root `.env` if you need to override the defaults.
   ```
   # server/.env
   MONGO_URI=your_mongodb_connection_string
   PORT=4000

   # .env
   VITE_API_URL=http://localhost:4000
   VITE_SOCKET_URL=http://localhost:4000
   ```
3. Start the backend:
   ```bash
   cd server
   npm run dev
   ```
4. In a second terminal, start the frontend:
   ```bash
   npm run dev
   ```
   The app runs at `http://localhost:3000`.

### Checks and build

```bash
npm run lint
npm --prefix server test
npm run build
```

The tests use real Mongoose schemas with in-memory storage. No database credentials are needed to run them.

## Running an auction

- Create a fresh room after updating. Rooms from before authenticated sessions have no verifiable host identity. The new server rejects attempts to join those rooms.
- Keep the host tab open. The tab stores its own session token and can reconnect after a refresh. Exit disconnects the room and offers a return link until another room is entered or the tab closes.
- A wicketkeeper-batsman uses a batsman slot. Exceeding a role limit eliminates the team. Full squads and teams at their overseas cap cannot buy another player or overseas player respectively.
- Amounts are in crores, in steps of one lakh. The minimum base price is 0.01 Cr. Bids must raise the price by at least 0.10 Cr.
- A timed round runs for 30 seconds after the last bid, even if everyone disconnects. Unsold players can be offered again. The auction ends when no team can make another valid purchase. The host can also finish between rounds from the player setup screen.

## Room access

The client checks the room password through `POST /api/server/lookup`, which returns only taken colours. Create and join each issue a private token. Room reads require that room's bearer token. Live actions use Socket.IO after a token-authenticated join. The old HTTP start and bid endpoints have been removed. Update the client and server together.

## Roster notes

Each player has an `isForeign` flag. Use the [IPL auction country list](https://www.iplt20.com/cms/files/jot2qw8s50z1/6E2lO7kLr5D84oVOWK5ObY/528abc7f4c308e5454e22988a2081107/IPL_2025_Auction_List_Nov_19.pdf) as a reference when reviewing the data. Five names could not be independently matched. Their flags follow their placement in the supplied dataset. Dinesh Balan is treated as domestic. Rassie van der Dussen Jr, Azam Khan Jr, Yankuba Sutherland and Matthew Jansen are treated as overseas.

> Never commit `.env` files or database credentials.
