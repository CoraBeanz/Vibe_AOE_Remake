# Hosting Hearthmarch

How to put the game online for you and your friends, how updates reach it, and how to run it from your own computer instead.

## What you are deploying

- **One small server.** A single Node.js program sends the game page to the browser, carries the game traffic over a WebSocket at `/ws`, and answers `/healthz` with `ok`.
- **One URL.** Everyone opens the same address. There is no database and no storage to set up.
- **It is small.** 512 MB of memory and a shared CPU are enough for a few 8-player games at once.
- **Everything is held in memory.** When the server restarts, the games in progress end. Deploying an update restarts it.
- **Only one copy may run.** A second copy would not know about the rooms on the first.

The repository already contains what a host needs: `Dockerfile` (how to build and run the server), `render.yaml` (Option A) and `fly.toml` (Option B).

## Option A (recommended): Render

You click through a few pages and Render does the rest from `render.yaml`. No terminal needed.

**Cost:** 7 US dollars a month for the server (0.5 CPU, 512 MB RAM, always on), billed by the second. The account itself (a "Hobby" workspace) is free. Each month includes 5 GB of outbound data, which should cover a few dozen hours of 8-player games, and 500 build minutes. Beyond that, data is $0.15 per GB and builds are $5 per 1,000 minutes. Expect about $7 in a normal month; a month with hundreds of merges can add a few dollars of build minutes.

1. Go to <https://render.com> and sign up with the GitHub account that owns the repository.
2. In the Render Dashboard, click **New > Blueprint**.
3. Click **Connect** next to `Vibe_AOE_Remake`. If the repository is not listed, follow the link on that page to give Render access to it on GitHub, then come back.
4. Give the Blueprint a name (for example `hearthmarch`) and keep the branch as `main`.
5. Render lists what it will create: one web service named `hearthmarch`. The plan is already chosen by `render.yaml` (the smallest paid one, $7 a month), so there is nothing to pick. If Render asks for a payment method, add a card.
6. Click **Deploy Blueprint**. The first build takes a few minutes.
7. Open the `hearthmarch` service. Its address is shown near the top of the page and looks like `https://hearthmarch.onrender.com`. The exact name can differ, so copy it from the page. This is the URL to share.
8. Check it: open `https://YOUR-ADDRESS/healthz`. It should show `ok`.

Good to know:

- **Region.** `render.yaml` uses Ohio, a reasonable middle for North America. Render cannot move a service after it is created, so if nearly everyone lives on the west coast, ask for `region` in `render.yaml` to be changed to `oregon` before step 2.
- **HTTPS** is automatic. A custom domain is optional (service **Settings > Custom Domains**; two are included).
- **To stop paying**, delete the service from the bottom of its **Settings** page.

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
7. The address is `https://YOUR-APP-NAME.fly.dev`. Check `https://YOUR-APP-NAME.fly.dev/healthz`: it should show `ok`.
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

Unlike Option A, this deploys every push to `main` straight away, without waiting for the checks.

## How friends join

1. Open the URL in a recent desktop browser.
2. One person creates a room.
3. That person shares the invite link or the room code that the game shows.
4. Everyone else opens the invite link, or opens the URL and enters the room code.

Nobody needs an account or an install.

## Updating

Merge a change into `main` and the host rebuilds and restarts the server by itself, usually within ten minutes. There is nothing to click.

- **Render** starts the deploy only after the GitHub checks on that commit pass. If the checks or the build fail, the previous version keeps running. Changes that touch only `docs/`, `tests/`, `.github/`, `README.md` or `fly.toml` do not deploy.
- **Fly.io** deploys every push to `main`, once the workflow from Option B is in the repository.
- **A deploy ends the games in progress.** Do not merge while people are playing. On Render you can also switch **Auto-Deploy** to **Off** on the service's **Settings** page for the evening (switch it back afterwards), or put `[skip render]` in a commit message to skip that one deploy.

## Running it on your own computer

You need [Node.js 22](https://nodejs.org) and a copy of the repository. In a terminal in that folder:

```sh
npm ci && npm run build && npm start
```

(In older Windows PowerShell, `&&` is not accepted: run the three commands one at a time.) Then open <http://localhost:8787>. Your computer is now the server: keep it on and awake while people play.

**LAN party (same Wi-Fi or network).** Friends open `http://YOUR-COMPUTER-IP:8787`, for example `http://192.168.1.23:8787`. To find the IP address: on Windows run `ipconfig` and read "IPv4 Address"; on macOS run `ipconfig getifaddr en0`; on Linux run `hostname -I`. If the firewall asks, allow Node.js on private networks.

**Friends elsewhere (tunnel).** A tunnel gives your computer a temporary public address. Cloudflare's Quick Tunnels need no account:

1. Install `cloudflared` from <https://developers.cloudflare.com/tunnel/downloads/>.
2. Leave `npm start` running and, in a second terminal, run `cloudflared tunnel --url http://localhost:8787`.
3. It prints an address ending in `trycloudflare.com`. Share that address.

The address changes every time you start the tunnel. Cloudflare offers Quick Tunnels for testing, with no uptime guarantee, and how smooth the game feels depends on your home internet connection. [Tailscale Funnel](https://tailscale.com/kb/1223/funnel) does the same job with an address that stays the same, but needs a Tailscale account.

## Troubleshooting

- **The page loads but the game never connects, or drops straight away.** Something between the player and the server is blocking WebSockets. School, office and hotel networks, some VPNs, antivirus "web protection" and some browser extensions do this. Try another network (a phone hotspot is a quick test), turn the VPN off, or try a private browser window. Nothing on the server can fix it.
- **The first visit takes about a minute, or rooms vanish after a quiet spell.** The service is on a free plan. A free Render instance sleeps after 15 minutes without traffic, takes about a minute to wake, forgets every room, and can restart at any time. Check that the service is on the $7 plan, which is what `render.yaml` asks for.
- **Everyone was disconnected at once.** The server restarted: a new deploy, a crash, or maintenance at the host. The rooms are gone, so create a new one. See "Updating" for how to avoid deploys during a game.
- **Is the server up?** Open `https://YOUR-ADDRESS/healthz`. It should show `ok`. If it does not, look at the **Events** and **Logs** pages of the service on Render, or run `fly logs --app YOUR-APP-NAME` for Fly.io.
- **An update did not appear (Render).** Look at the commit on GitHub. A red cross means the checks failed and Render did not deploy it. The service's **Events** page lists every deploy.
- **Some players cannot find the room (Fly.io).** Two machines are running. See step 8 of Option B.
- **The game feels laggy for everyone.** The server may be far from the players. See the region note under Option A; on Fly.io the region is `primary_region` in `fly.toml`.

## Prices

Prices and limits were checked on 7 December 2026 and change often. Current figures: [Render pricing](https://render.com/pricing), [Render free plan limits](https://render.com/docs/free), [Fly.io pricing](https://fly.io/docs/about/pricing/), [Cloudflare Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/).
