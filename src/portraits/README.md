# Player portrait overrides

Add a square portrait you have permission to use here. Name the file after the
player's eight-character ID from [player metadata](../../scripts/player-metadata.json)
and use a lowercase `.webp`, `.jpg`, `.jpeg` or `.png` extension. For example,
`e249fdaa.webp` replaces Aakash Chopra's portrait throughout the app.

Use one file per player and rebuild the frontend. These files take priority
over remote links, so updating a photo requires no model training or database
changes. To update a remote link, follow the [profile guide](../../scripts/PLAYER_METADATA.md).

Run this from the repository root to list players without a remote portrait.

```sh
node -e "for (const p of require('./server/data/players.json')) if (!p.image) console.log(p.id, p.name)"
```
