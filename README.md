# Pela

A pet passport that lives on the blockchain. It started with two dogs: Pechi, a Belgian Malinois, and Bella, a mixed-breed rescue.

Each pet and its care history are stored by a Solidity smart contract, so once a vet stamps a visit, nobody can quietly change it later. The text of each stamp stays private: the chain only holds a salted fingerprint (hash) of it, and the note itself is kept encrypted off-chain, where it can really be deleted. The people side (names, emails, bios) also stays off-chain in SQLite, where it can be edited or deleted like any normal account.

![Solidity](https://img.shields.io/badge/Solidity-0.8.28-363636?logo=solidity)
![OpenZeppelin](https://img.shields.io/badge/OpenZeppelin-5-4E5EE4?logo=openzeppelin)
![Hardhat](https://img.shields.io/badge/Hardhat-2-FFF100)
![Network](https://img.shields.io/badge/network-Sepolia-6B4C34)
![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs)

## The smart contract

All the rules live in one contract: [`smart-contract/contracts/Pela.sol`](smart-contract/contracts/Pela.sol).

The first version was deployed on Sepolia at [`0xdC62b97204066efFC834724D8261ef312839c08f`](https://sepolia.etherscan.io/address/0xdC62b97204066efFC834724D8261ef312839c08f). The hardened contract in this repository changes the ABI, so it needs a fresh deploy (see [Deploying](#deploying)); until then, `web-app/src/lib/contract.json` points at a local Hardhat deploy.

| Role | On-chain role | Can do |
|------|---------------|--------|
| Admin | `DEFAULT_ADMIN_ROLE` | Grant and revoke roles, pause and unpause, edit or retire any pet, edit or delete any stamp |
| Editor (vet or trainer) | `EDITOR_ROLE` | Stamp pets they're assigned to; edit or delete their own stamps while still assigned |
| Viewer (owner) | `VIEWER_ROLE` | Register pets, and while they hold the role, edit, retire and assign vets to their own pets |

Two records are stored: `Pet` and `CareLog` (shown as a stamp in the app). Both can be created, read, updated and deleted. Deleting marks them inactive so the history stays, and every edit or withdrawal records who did it (`updatedBy`, plus the actor in each event). A `CareLog` holds only `keccak256(salt ‖ note)`, never the note text. A vet's visas stop working when their Editor role is revoked, and re-granting the role doesn't bring them back; each owner has to grant a new visa. A retired passport is read-only for everyone, the last admin can't leave, and birthdays can't be in the future. The full function list is in [`smart-contract/README.md`](smart-contract/README.md).

## Where stamp notes live

1. The vet writes a note. The browser picks a random 32-byte salt and computes `keccak256(salt ‖ note)`.
2. The note goes to `POST /api/notes`. The server checks on-chain that the wallet holds a valid visa for that pet (or is an admin), then stores the note encrypted with AES-256-GCM.
3. The vet's wallet sends only the hash to the contract.
4. `GET /api/pets/:id/notes` returns notes only to the pet's owner, its current vets and admins, again checked on-chain. The browser recomputes each hash and shows a note only if it matches the chain, so not even the server can change a note without it being noticed.
5. When a stamp is withdrawn, its note is deleted from the database on the next read. When a stamp is edited, the old note stops being served at once and is deleted once it is 15 minutes old (that window keeps notes whose transaction is still being confirmed).

The contract enforces everything; the website only hides buttons a wallet can't use.

## What's in this repository

| Folder or file | What it is |
|----------------|------------|
| [`smart-contract/`](smart-contract/) | The Solidity contract, its tests and the deploy script (Hardhat) |
| [`web-app/`](web-app/) | The website and its API: wallet sign-in, profiles, pages for owners, vets and admins (Next.js) |
| [`docs/`](docs/) | The design system: colours, type, motion and component rules |
| [`tools/`](tools/) | Helpers: the installer packer and the image-generation scripts |
| `setup.ps1` | One command on Windows to install, test and start everything |

Each folder has its own README listing what every file does.

```
pela/
├─ smart-contract/
│  ├─ contracts/Pela.sol        the contract
│  ├─ test/Pela.test.js         contract tests
│  ├─ scripts/deploy.js         deploy and seed
│  └─ deployments/sepolia.json  where it's deployed
├─ web-app/
│  ├─ src/app/                  pages and API routes
│  ├─ src/components/           interface, grouped by feature
│  ├─ src/lib/                  contract access (shared)
│  ├─ src/lib/server/           sign-in, sessions, database (server only)
│  ├─ public/images/            pet photos and logo
│  └─ test/                     unit and API tests
├─ docs/design-system.md
├─ tools/
└─ setup.ps1
```

## Running it locally

You need Node.js 22.13 or newer and MetaMask (or another browser wallet).

On Windows, one command installs everything, runs the tests, starts a local chain, deploys, seeds Pechi and Bella, and opens the app:

```powershell
powershell -ExecutionPolicy Bypass -File .\setup.ps1 -Start
```

On any OS you can do it by hand in three terminals:

```bash
# 1. a local chain
cd smart-contract && npm install && npx hardhat node

# 2. deploy and seed (this also writes web-app/src/lib/contract.json)
cd smart-contract && npm run deploy:local

# 3. the website
cd web-app && npm install
cp .env.example .env.local    # then set SESSION_SECRET (32+ random characters)
npm run dev
```

`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` prints a usable secret. The site runs at http://localhost:3000, and a short guide opens on your first visit.

In MetaMask, add a network with RPC `http://127.0.0.1:8545`, chain ID `31337` and currency `ETH`, then import the private keys the Hardhat window prints. Account #0 is the admin, #1 is the vet (Editor) and #2 owns Pechi and Bella (Viewer). After restarting the chain, go to MetaMask → Settings → Advanced → Clear activity tab data, or it will try to reuse old nonces.

To use Sepolia instead of a local chain, deploy the contract there first (see [Deploying](#deploying)); the deploy writes `web-app/src/lib/contract.json` for you.

## How sign-in works

1. The wallet connects and switches to the right chain.
2. The server hands out a one-time code, stored in SQLite and valid for 10 minutes.
3. You sign a "Sign-In with Ethereum" (EIP-4361) message. Signing is free; no gas.
4. The server checks the signature, domain, chain, message age and code (each code works once), then sets a signed, `httpOnly`, `SameSite=Strict` session cookie. In production the domain comes from `APP_DOMAIN` instead of the request.
5. Profile routes allow your own address or an admin. Admin status is read live from the contract.

If the wallet switches network later, the site says so and asks to switch back before the next transaction.

## Tests

```bash
cd smart-contract && npm test && npm run coverage   # contract, roles, edge cases
cd web-app && npm test                              # sessions, sign-in, validation, database, rate limits, guide
cd web-app && npm run test:e2e                      # live API; needs the chain, a deploy and npm run dev
```

## Settings

Each part reads its settings from an env file you create by copying the example next to it. Never commit the real files.

`web-app/.env.local` (copy of `web-app/.env.example`; `setup.ps1` makes one for you):

| Setting | What it's for |
|---------|---------------|
| `SESSION_SECRET` | Required. 32+ random characters; signs the session cookie |
| `NOTES_KEY` | Optional. 64 hex characters (32 bytes) used to encrypt stamp notes. If empty, a key is derived from `SESSION_SECRET`, so changing that secret makes existing notes unreadable |
| `NEXT_PUBLIC_RPC_URL` | Optional. Leave empty to use the public RPC of the chain in `src/lib/contract.json` (127.0.0.1:8545 for a local deploy, a public Sepolia node for Sepolia) |
| `DB_PATH` | Optional. Where the SQLite file for profiles lives; defaults to `./pela.db` |
| `APP_DOMAIN` | Required in production. The exact host people sign in on, such as `pela.example.com`; sign-in messages for any other domain are rejected, and the server refuses to start without it |
| `TRUST_PROXY` | Set to `1` only behind a reverse proxy you control that appends to `X-Forwarded-For`, so rate limits go per client IP. Only the last address (the one your proxy added) is trusted |

`smart-contract/.env` (copy of `smart-contract/.env.example`; only needed to deploy to Sepolia):

| Setting | What it's for |
|---------|---------------|
| `DEPLOYER_PRIVATE_KEY` | The wallet that deploys the contract and becomes its admin. Use a throwaway, testnet-only key |
| `SEPOLIA_RPC_URL` | Optional. Defaults to the free public node `https://ethereum-sepolia-rpc.publicnode.com` |
| `ETHERSCAN_API_KEY` | Optional. Lets `npx hardhat verify` publish the contract source on Etherscan |

## Deploying

The contract: fill in `smart-contract/.env` from `.env.example` with a throwaway, testnet-only key funded from a faucet, then run `npm run deploy:sepolia`. The script writes the address and ABI to `web-app/src/lib/contract.json`, records the deployment in `smart-contract/deployments/sepolia.json` (commit both), and writes the seed stamp notes to `web-app/.pela-seed-notes.json`, which the web server encrypts and imports on its next start and then deletes. The deployer becomes the admin.

The website: the profile store is a SQLite file, so it needs a long-running Node server with a persistent disk, such as a VPS, Fly.io, Railway or a Docker container with a volume. Serverless hosts like Vercel throw the file away between requests; to use one, swap `web-app/src/lib/server/profiles.js` for a Postgres version with the same functions. Set these in production (all listed in `web-app/.env.example`):

- `SESSION_SECRET`: 32+ random characters.
- `NOTES_KEY`: 64 random hex characters, so notes don't depend on the session secret. Back it up; without it the notes can't be read.
- `NEXT_PUBLIC_RPC_URL`: the same RPC the contract was deployed to.
- `APP_DOMAIN`: the exact host people sign in on.
- `TRUST_PROXY=1`: only behind a reverse proxy you control, so rate limits go per IP.
- `DB_PATH`: where the SQLite file lives on the persistent disk.

The server sends a Content Security Policy, `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy and, in production, HSTS (see `web-app/next.config.mjs`). Serve it over HTTPS.

## Known limits

- An editor's "assigned pets" list checks every pet. That's fine for a few thousand; beyond that, index the `EditorAssigned` events.
- The rate limiter counts in memory, per process. More than one server instance needs Redis. Without `TRUST_PROXY`, every client shares one bucket.
- The note text is off-chain, but the fact that a stamp exists, its care type, date and author are on-chain and public.
- Anyone who already learned a note can confirm it against the hash on-chain; the random salt stops anyone from guessing notes they haven't seen.
- Sessions are signed cookies that last 7 days. Signing out deletes the cookie, but a copied cookie stays valid until it expires.
