# Hosting Hearthmarch

How to put the game online for you and your friends, how updates reach it, and how to run it from your own computer instead.

## What you are deploying

- **One small server.** A single Node.js program sends the game page to the browser, carries the game traffic over a WebSocket, and runs every match (the server simulates each game itself, so nobody can cheat by changing their own copy).
- **One URL.** Everyone opens the same address. There is no database, no storage and no account system to set up.
- **Everything is held in memory.** When the server restarts, the games in progress end. Deploying an update restarts it.
- **Only one copy may run.** A second copy would not know about the rooms on the first.

What the server answers:

| Path | What it is |
|---|---|
| `/` | The game itself (the page and its files). |
| `/ws` | The WebSocket that carries lobbies and matches. |
| `/healthz` | Shows `ok` while the server is up. Hosts use it to check on the server. |
| `/api/info` | A few numbers: version, open rooms, running matches, players online, and `uptime` in seconds since the last restart. |

Limits built into the server:

- A room holds up to 8 players (bots fill empty seats) and up to 8 spectators.
- At most 60 rooms and 300 connections at once, and 24 connections from one internet address.
- A player who loses their connection during a match keeps their seat and can come back by reopening the page. After about **ten seconds** away a bot of the Medium level (a regent) plays the seat for them, and hands it back the moment they return, so their team does not play a town short. A player who leaves on purpose resigns.
- A match that every human has left is closed after ten minutes.

How much machine it needs. These were measured on the image built from this repository's `Dockerfile`, held to the smallest paid Render plan (512 MB of memory, half a CPU):

| Situation | Memory | CPU |
|---|---|---|
| Idle | about 20 MB | none |
| One 8-player match | about 50 MB | 1 to 3% of one core |
| One 8-seat match with seven Hard bots, 24 game-minutes in | about 110 MB | 4 to 5% of one core |
| Three such matches at once, 20 game-minutes in | 115 to 135 MB | 5 to 12% of one core |

So the smallest plan carries several full matches at once with room to spare.

The repository already contains what a host needs: `Dockerfile` (how to build and run the server), `render.yaml` (Option A) and `fly.toml` (Option B).

## Option A (recommended): Render

You click through a few pages and Render does the rest from `render.yaml`. No terminal needed.

**Cost:** 7 US dollars a month for the server (0.5 CPU, 512 MB RAM, always on), billed by the second. The account itself (a "Hobby" workspace) is free. Each month includes 5 GB of outbound data and 500 build minutes. An 8-player match sends roughly 50 to 100 MB an hour in total once network overhead is counted, so 5 GB is 50 to 100 hours of full 8-player games, and one build takes a minute or two. Beyond the allowance, data is $0.15 per GB (about one cent per extra hour of play) and builds are $5 per 1,000 minutes. Expect $7 in a normal month.

1. Go to <https://render.com> and sign up with the GitHub account that owns the repository.
2. In the Render Dashboard, click **New > Blueprint**.
3. Click **Connect** next to `Vibe_AOE_Remake`. If the repository is not listed, follow the link on that page to give Render access to it on GitHub, then come back.
4. Give the Blueprint a name (for example `hearthmarch`) and keep the branch as `main`.
5. Render lists what it will create: one web service named `hearthmarch`. The plan is already chosen by `render.yaml` (the smallest paid one, $7 a month), so there is nothing to pick. If Render asks for a payment method, add a card.
6. Click **Deploy Blueprint**. The first build takes a few minutes.
7. Open the `hearthmarch` service. Its address is shown near the top of the page and looks like `https://hearthmarch.onrender.com`. The exact name can differ, so copy it from the page. This is the URL to share.
8. Check it as described under [Checking that it works](#checking-that-it-works).

One thing to decide before step 2:

- **Region.** `render.yaml` says `virginia`, the US east coast, which is the repository owner's choice. Render cannot move a service after it is created, so change `region` in `render.yaml` before the first deploy if the players live elsewhere: `ohio` is a middle for North America, `oregon` the west coast, `frankfurt` Europe, and `singapore` is the fifth choice.

Good to know:

- **Every merge to `main` restarts the server and ends the games in progress.** See [Before a game night](#before-a-game-night-pause-updates).
- **HTTPS** is automatic. A custom domain is optional (service **Settings > Custom Domains**; two are included).
- **To stop paying**, delete the service from the bottom of its **Settings** page, and then remove the Blueprint as well (open it from the **Blueprints** page). If only the service is deleted, the next change to `render.yaml` creates it again.

### Before a game night: pause updates

`render.yaml` tells Render to deploy `main` whenever a change lands there and the GitHub checks pass. A deploy starts a fresh server; one minute later Render shuts the old one down, and every match on it ends. Rooms do not carry over.

To make sure nothing interrupts an evening of games:

1. Open the `hearthmarch` service on Render and go to **Settings**.
2. Under **Auto-Deploy**, choose **Off**.
3. When you are done playing, set it back to **After CI Checks Pass**.
4. If changes were merged in the meantime, deploy them: on the service page click **Manual Deploy > Deploy latest commit**.

Two smaller tools: a commit whose message contains `[skip render]` is not deployed, and changes that touch only documentation, tests, development scripts or `.github/` never deploy (they are not part of the server). A change to `render.yaml` itself also sets Auto-Deploy back to what the file says.

## Option B (fallback): Fly.io

Cheaper, with more server locations (Virginia, New Jersey, Chicago, Dallas, Los Angeles, San Jose, Toronto), but it is set up from a terminal.

**Cost:** about 4 US dollars a month: $3.69 for one always-on machine with 512 MB in the Virginia region, plus $0.02 per GB of outbound data. There is no free plan, and the short free trial is not enough to run a server, so add a card.

1. Create an account at <https://fly.io> and add a credit card under Billing.
2. Install the `fly` command:
   - macOS or Linux: `curl -L https://fly.io/install.sh | sh`
   - Windows (PowerShell): `iwr https://fly.io/install.ps1 -useb | iex`
3. Sign in: `fly auth login`
4. Open a terminal in your copy of the repository. If you do not have one: `git clone https://github.com/CoraBeanz/Vibe_AOE_Remake.git`, then `cd Vibe_AOE_Remake`.
5. Pick a name. It becomes the address, and it must be unused across all of Fly.io: `fly apps create YOUR-APP-NAME`
6. Build and start the server: `fly deploy --ha=false --app YOUR-APP-NAME`

   Do not leave out `--ha=false`. Without it Fly starts two machines, and players end up split between them.
7. The address is `https://YOUR-APP-NAME.fly.dev`. Check it as described under [Checking that it works](#checking-that-it-works).
8. Confirm there is exactly one machine: `fly status --app YOUR-APP-NAME`. If it lists two, run `fly scale count 1 --yes --app YOUR-APP-NAME`.

To make Fly redeploy when `main` changes:

1. Create a deploy token and copy everything it prints: `fly tokens create deploy --app YOUR-APP-NAME`
2. On GitHub, open the repository's **Settings > Secrets and variables > Actions**, click **New repository secret**, name it `FLY_API_TOKEN` and paste the token.
3. Add this file to the repository as `.github/workflows/fly-deploy.yml`, with your app name in the last `run` line:

   ```yaml
   name: Deploy to Fly.io
   on:
     push:
       branches: [main]
   jobs:
     deploy:
       runs-on: ubuntu-latest
       concurrency: deploy-group
       steps:
         - uses: actions/checkout@v4
         - uses: superfly/flyctl-actions/setup-flyctl@master
         - run: flyctl deploy --remote-only --ha=false --app YOUR-APP-NAME
           env:
             FLY_API_TOKEN: ${{ secrets.FLY_API_TOKEN }}
   ```

Unlike Option A, this deploys every push to `main` straight away, without waiting for the checks, and there is no switch to pause it: to protect a game night, do not merge while people are playing.

## Checking that it works

Replace `YOUR-ADDRESS` with the address of your server (on your own computer that is `localhost:8787`, with `http://`).

1. Open `https://YOUR-ADDRESS/healthz`. It should show `ok`.
2. Open `https://YOUR-ADDRESS/api/info`. It shows the version and an `uptime` in seconds. Right after a deploy the uptime is small, which is how you can tell that the new version is the one running.
3. Open `https://YOUR-ADDRESS`, click **Multiplayer** and look at the bottom of the panel: it should say **Game server online**.
4. Click **Create room**, then **Fill with bots** and **Start match**. If the match starts, everything works.

## How friends join

1. Open the URL in a recent desktop browser (Chrome, Edge, Firefox or Safari).
2. One person clicks **Multiplayer**, then **Create room**.
3. That person shares the invite link (**Copy invite link**) or the five-letter room code.
4. Everyone else opens the invite link, or opens the URL, clicks **Multiplayer** and enters the code.
5. Each guest clicks **Ready**, and the person who created the room clicks **Start match**.

Nobody needs an account or an install. Someone who arrives after the match has started watches it as a spectator.

## Updating

Merge a change into `main` and the host rebuilds and restarts the server by itself, usually within ten minutes. There is nothing to click.

- **Render** starts the deploy only after the GitHub checks on that commit pass. If the checks or the build fail, the previous version keeps running. Changes that touch only `docs/`, `tests/`, `scripts/`, `.github/`, Markdown files or `fly.toml` do not deploy.
- **Fly.io** deploys every push to `main`, once the workflow from Option B is in the repository.
- **A deploy ends the games in progress.** See [Before a game night](#before-a-game-night-pause-updates).
- **Open tabs must be refreshed after an update.** The page and the server have to come from the same version. A tab that was opened before the update is told "This page is out of date. Refresh it to load the current version of the game." Refreshing fixes it.

## Running it on your own computer

You need [Node.js](https://nodejs.org) 20 or newer (22 is what the hosted version uses) and a copy of the repository. In a terminal in that folder:

```sh
npm ci
npm run build
npm start
```

Then open <http://localhost:8787>. Your computer is now the server: keep it on and awake while people play. Stop it with Ctrl+C.

If you have Docker and would rather not install Node.js: `docker build -t hearthmarch .` and then `docker run --rm -p 8787:8787 hearthmarch` do the same.

### LAN party (same Wi-Fi or network)

Friends open `http://YOUR-COMPUTER-IP:8787`, for example `http://192.168.1.23:8787`. Note `http`, not `https`.

Finding your IP address:

- **Windows:** open a terminal, run `ipconfig`, and read "IPv4 Address" under the Wi-Fi or Ethernet adapter you are using (not one named VPN, WSL or VirtualBox).
- **macOS:** run `ipconfig getifaddr en0` (try `en1` if that prints nothing), or open **System Settings > Wi-Fi > Details** and read "IP address".
- **Linux:** run `hostname -I`.

Letting friends through the firewall:

- **Windows:** the first time `npm start` runs, Windows asks whether to allow "Node.js JavaScript Runtime". Tick **Private networks** and click **Allow**. If you dismissed that box, open **Windows Security > Firewall & network protection > Allow an app through firewall**, find Node.js and tick **Private**. Your Wi-Fi must also be marked as a private network (**Settings > Network & Internet > Wi-Fi >** your network **> Private network**).
- **macOS:** the firewall is off unless you turned it on. If it is on, macOS asks whether `node` may accept incoming connections: click **Allow**.

### Friends elsewhere (tunnel)

A tunnel gives your computer a temporary public address. Cloudflare's Quick Tunnels need no account:

1. Install `cloudflared` from <https://developers.cloudflare.com/tunnel/downloads/>.
2. Leave `npm start` running and, in a second terminal, run `cloudflared tunnel --url http://localhost:8787`.
3. It prints an address ending in `trycloudflare.com`. Share that address.

The address changes every time you start the tunnel. Cloudflare offers Quick Tunnels for testing, with no uptime guarantee, and how smooth the game feels depends on your home internet connection. We have not tested the game through a tunnel ourselves. [Tailscale Funnel](https://tailscale.com/kb/1223/funnel) does the same job with an address that stays the same, but needs a Tailscale account.

## Settings

The server needs no configuration. These environment variables exist for special cases:

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | Port to listen on. Hosts set it for you (`render.yaml` and `fly.toml` both say 8787). |
| `HOST` | all interfaces | Network interface to listen on. Set `HOST=127.0.0.1` to make the server reachable from your own computer only. |
| `STATIC_DIR` | `dist/client` next to the server bundle | Folder that holds the built game page. |
| `TRUST_PROXY` | on | The per-address connection limit reads the visitor's address from the `X-Forwarded-For` header, which is what a host's proxy sends. Set `TRUST_PROXY=0` if the server is exposed to the internet directly, with no proxy in front. |

To use another port at home: `PORT=9000 npm start` on macOS and Linux, or `$env:PORT=9000; npm start` in Windows PowerShell.

## Troubleshooting

- **The Multiplayer screen says "The game server is not answering".** The page loaded but it cannot reach the server.
  - On a hosted server right after an update: the server is restarting. Wait a minute and refresh.
  - When developing with `npm run dev:client` alone: the page is there but no server is running. Use `npm run dev`, or `npm run build` and `npm start`.
  - For one player only: something between that player and the server blocks WebSockets. School, office and hotel networks, some VPNs, antivirus "web protection" and some browser extensions do this. Try another network (a phone hotspot is a quick test), turn the VPN off, or try a private browser window. Nothing on the server can fix it.
- **"This page is out of date."** The server was updated while the tab was open. Refresh the page (Ctrl+Shift+R, or Cmd+Shift+R on a Mac, forces a full reload).
- **"Connection lost. Reconnecting…" during a match.** The player's connection dropped. The game reconnects by itself. If the page was closed, reopening the same address in the same browser returns the player to their seat. After about ten seconds a bot plays the seat until they are back, so there is no need to pause, though any player still can.
- **Everyone was disconnected at once, or "There is no room …".** The server restarted: a new deploy, a crash, or maintenance at the host. The rooms are gone, so create a new one. See [Before a game night](#before-a-game-night-pause-updates).
- **Friends on the same network cannot open the page.** Check, in this order: the address starts with `http://` and ends with `:8787`; it uses the IPv4 address of the adapter you are actually connected with; the firewall allows Node.js on private networks (see above); both computers are on the same network (a "guest" Wi-Fi often keeps devices apart); no VPN is running on either computer.
- **The first visit takes about a minute, or rooms vanish after a quiet spell.** The service is on Render's free plan, which sleeps after 15 minutes without traffic, forgets every room and can restart at any time. Check that the service is on the $7 plan, which is what `render.yaml` asks for.
- **An update did not appear (Render).** Look at the commit on GitHub. A red cross means the checks failed and Render did not deploy it. Otherwise open the service's **Events** page, which lists every deploy and why it started or was skipped. Auto-Deploy may also still be **Off** from a game night.
- **The build failed (Render or Fly.io).** The previous version keeps running. Open the failed deploy's log. The usual cause is `package-lock.json` not matching `package.json` (the log shows `npm ci` complaining): run `npm install` on your computer and commit the updated `package-lock.json`. To try the same build yourself, run `docker build -t hearthmarch .` in the repository.
- **Some players cannot find the room (Fly.io).** Two machines are running. See step 8 of Option B.
- **The game feels laggy for everyone.** The server may be far from the players. See the region note under Option A; on Fly.io the region is `primary_region` in `fly.toml`. Every order travels to the server and back before it happens, so distance matters more than server size.
- **Is the server up?** See [Checking that it works](#checking-that-it-works). Logs are on the service's **Logs** page on Render, or `fly logs --app YOUR-APP-NAME` for Fly.io.

## For developers

- The image is built by the two-stage `Dockerfile`: stage one runs `npm ci` and `npm run build`, stage two keeps only `dist/` and `package.json` and runs `node dist/server/index.js` as the unprivileged `node` user. The server bundle has no runtime dependencies.
- The page and the server must come from the same commit. The server refuses pages from another build, and the simulation on both sides has to be identical. Building both in one image guarantees it.
- The server handles `SIGTERM` (sent by every host before a restart): it closes all sockets and exits in well under a second.
- `.github/workflows/docker.yml` builds the image and checks the running container whenever the `Dockerfile`, the dependencies or `server/` change. Render deploys only when every check on a commit has passed.
- The server sends a WebSocket ping every 25 seconds, which keeps connections alive through host proxies that close idle ones.

## Prices

Prices and limits were checked on 7 December 2026 and change often. Current figures: [Render pricing](https://render.com/pricing), [Render free plan limits](https://render.com/docs/free), [Fly.io pricing](https://fly.io/docs/about/pricing/), [Cloudflare Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/).
