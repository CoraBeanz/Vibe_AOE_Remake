# Hearthmarch design research

**What players love about the classic medieval "ages" RTS, what frustrates them, and what a successor should borrow.**

Researched on 7 December 2026 from public web pages. This document is input for design decisions. It is not a specification, and nothing in it has been playtested.

---

## 0. Scope, method and how far to trust this

**Subject.** *Age of Empires II* (1999) and its HD (2013) and Definitive (2019) editions, called "the classic" below, plus newer strategy games that might supply ideas.

**Method.** One researcher, one pass. 67 pages were read through a search engine and direct page fetches, at a slow pace, with no bulk crawling. Sources were Steam community discussions and reviews for both re-releases, the official series forum, AoEZone, the Voobly forum index, press reviews, developer postmortems and design essays. Everything is paraphrased.

**Limits to keep in mind.**

- Forum threads are opinions from people who chose to post. A thread with 15 replies is not a survey. Where I report a split of opinion, it describes that thread only.
- Voobly and Reddit were mostly unreachable (details in section 9). The Voobly picture is thinner than the owner asked for and is partly second-hand.
- The page reader returned a summary of each page. I did not see every reply in long threads, and Steam shows only the first 15 comments.

**Evidence labels.**

| Label | Meaning |
|---|---|
| **Strong** | Three or more independent sources agree, or a developer states it with data |
| **Moderate** | Two sources, or one substantial thread with many participants |
| **Thin** | One post, one short thread, or one review |
| **BK** | My background knowledge of the genre, not re-checked in this session |

Sources are cited as [S1] to [S67] and listed in section 9.

**Hearthmarch baseline.** Taken from the project brief, plus a read-only keyword skim of `src/sim` on the research date. The skim found:

- No patrol, stance, shelter (garrison), tribute or attack-ground command in `commands.ts`.
- The Great Hall is buildable (300 wood, 120 stone), so booming on several halls already works.
- Spearman, Skirmisher and Outrider cost no gold.
- The default population cap is 200 per player, configurable from 25 to 300.
- A void terrain type already exists for a space biome.
- The forest map description says players can chop a new way through.

Other work was in progress in the repository, so verify each of these before relying on it. I did not check client or lobby features such as chat.

**Naming.** Every proposed mechanic has a working name original to Hearthmarch. Other games' names appear only to say where an idea came from.

---

## Summary

**Five things that make the classic beloved**

1. The economy is the game. Booming, balancing four resources and racing through the ages decide more matches than unit control does.
2. Many factions share one readable roster. Variety comes from bonuses, so players can read any fight and still find new strategies after years.
3. Combat is physical and legible. Arrows can be dodged, archers can hit and run, and one well-controlled siege engine can beat a crowd. Players criticised *Age of Empires IV* for arrows that track their targets.
4. Map types have strong identities. Open maps and closed forest maps produce different games and different team roles, and players care enough to quit queues over the map.
5. It is a social hobby. Friends, family, team games, custom scenarios, spectating and steady patches keep people playing. What players hate most is technical (pathfinding, lag, drops) or friction (walling chores, map dodging), not the core design.

**Top recommendations** (full list with reasoning in section 6)

1. Economy and production at a glance: HUD counts, idle indicators, a production strip.
2. Stances, patrol and hold.
3. Team kit: pings, chat, shouts, tribute.
4. Fair lobbies: balanced shuffle, handicaps, map vote.
5. Concord victory on waystones, plus pacing and start options.
6. Responsiveness and pathing as a tested pillar.
7. Rejoin, a seat-holding bot, pause and autosave.
8. Battle Ledger, replays and spectators.
9. Line-drag formations, a spacing toggle and attack-ground.
10. Walls and gates with explicit rules.
11. A hybrid map with flank and pocket seats.
12. Age Oaths: a choice at every age-up, built as a visible monument.

---

## 1. What players love most about the classic (ranked)

The ranking weighs how often a theme appeared across independent sources and how central those sources said it was.

### 1. The economy is the game, and it is tied to the fighting

**Evidence: Strong.**

- The top player interviewed by Vice puts the appeal on juggling four resources against the chosen strategy. The article calls that interplay the heart of the game [S3].
- The accepted answer in a Steam HD thread says strategy and economy matter more than tactics. It describes outlasting a larger army through economy and trade [S2].
- A design retrospective argues that economy and technology management can match the advantage of unit micromanagement [S7].
- A replay-review guide for improving players treats a lost fight as the least likely cause of a loss. It checks villager counts at each age-up, idle time at the town centre and unspent resources first [S34].

**For Hearthmarch.** Protect the boom: several halls, economy upgrades, the planned market. Never automate its decisions.

### 2. Depth that keeps unfolding

**Evidence: Strong.**

- Steam posters compare the game to chess, twice in one thread [S4]. An official-forum poster calls it easy to start and hard to master [S1].
- Vice reports that the metagame was still shifting 17 years after release [S3].
- One Steam poster argues the execution ceiling is a strength, because improving players keep finding new decisions to make [S2].
- A feature article counts more than a thousand possible one-on-one faction matchups [S8].

**For Hearthmarch.** Depth should come from interactions between simple systems, not from a long feature list.

### 3. Many factions on one shared, readable roster

**Evidence: Strong.**

- Vice: each civilisation has bonuses and a signature strategy, and each has weaknesses [S3].
- Retrospective: every faction plays the same at the basic level, so anyone can pick one up, and study reveals more [S7].
- Faction variety was among the most-mentioned reasons in the official "why people love it" thread [S1]. The Steam answer credits shared common units for letting players choose a style [S2].
- Counter-evidence: *Age of Mythology: Retold* had to smooth its most unusual faction because of a high barrier to entry [S54]. Strong paid factions drew "pay to win" complaints [S11].

**For Hearthmarch.** Four factions with bonuses on a shared roster is the right shape. Add uniqueness in small doses.

### 4. Combat you can read and outplay with your hands

**Evidence: Strong.**

- Vice: history makes events legible, since knights charging pikes needs no explanation. One well-controlled mangonel can beat a group of crossbowmen [S3].
- When a forum poster proposed slowing archer attacks, most replies defended instant, fluid control. Hit-and-run was called the archer's role, and the slower cavalry archer of the Definitive Edition was called sluggish [S37].
- A critic of *Age of Empires IV* listed arrows that track their target as a flaw [S38].
- PC Gamer's main gameplay criticism of the Definitive Edition was that melee brawls are hard to read [S10].

**For Hearthmarch.** Real projectiles, a wind-up followed by free movement, and the Leading Shots technology are exactly right. Invest in melee readability.

### 5. Maps with strong identities, generated fresh each game

**Evidence: Strong.**

- Random maps are cited as a main source of replayability [S8]. Steam reviewers praise the map options [S5].
- Ranked players quit matches at the loading screen to avoid a map type they dislike. The open map was the most wanted, and closed maps have loyal fans of their own [S17], [S30], [S31].
- Team roles change with the map. Open maps are driven by the flank players, forest maps by the sheltered economy players [S33].

**For Hearthmarch.** Two archetypes is the right start. Add a hybrid and a lobby map vote.

### 6. It is a social game

**Evidence: Moderate to strong.**

- Nostalgia and playing with family or friends are the most common themes in the top-rated Steam reviews of both editions. One reviewer with more than 5,000 hours plays with their adult children [S5], [S6].
- A Steam poster citing a statistics site counts roughly 246,000 accounts with ten or more ranked team games. I did not verify the figure [S4].
- Fan casters and community tournaments kept the game alive. One 2020 tournament peaked near 58,000 viewers [S8].
- Spectator tools were the most-praised feature of the community patch on Voobly [S41], [S42].

**For Hearthmarch.** Lobby, team tools, spectating and replays are core features for a group of eight friends.

### 7. A slow fuse: quiet opening, then races and escalation

**Evidence: Moderate.**

- The early ages are deliberately slower, which gives players room to plan [S7].
- In a 2025 thread most posters defended the slow start for its scouting and uncertainty. A minority prefer the head-start mode [S29].
- One Steam answer says the game is not frantic. Another poster in the same thread calls it very micro-intensive [S2].
- Defenders of hunting say it supplies the fast food that makes an early age-up possible. Without it, they say, the first age would be a slow limbo [S22].

**For Hearthmarch.** Keep the Hearth Age short and give it decisions. Offer a head-start option.

### 8. Many ways to play besides ranked one-on-one

**Evidence: Moderate.**

- The official thread lists campaigns, skirmish against the computer, custom scenarios and the editor [S1].
- *StarCraft II*'s developers say most of their players play the campaign, and that co-op drew in players of every skill level [S61].
- Custom scenarios are the heart of the Voobly forum. Variants of the auto-spawn battle scenario are among its most-read threads [S39], [S40]. The same scenario is on the official list of party scenarios from 2024 [S45].
- The Definitive Edition added co-op campaigns in June 2021 [S11].

**For Hearthmarch.** Co-op against bots and one party mode matter more for this group than a long campaign.

### 9. Continuous care

**Evidence: Moderate.**

- Players praise regular updates and conveniences that kept the original's character [S1], [S5].
- PC Gamer's favourite single change was farms that reseed themselves [S10].
- Fans who built a mod became the developers [S8]. A community patch kept improving the old version on Voobly [S41], [S15].

**For Hearthmarch.** Ship small improvements steadily and keep a changelog the friends can read.

### 10. Theme, look and sound

**Evidence: Moderate.**

- Art was the most-mentioned topic in the official thread [S1].
- Steam reviewers praise the soundtrack and destruction animations [S5].
- One poster prefers the older, crisper graphics because terrain height reads better [S15].

**For Hearthmarch.** Readability over fidelity suits a game that must stay light.

---

## 2. What frustrates them, and what a new game can fix

| # | Frustration | Evidence | Fixable in Hearthmarch |
|---|---|---|---|
| 1 | Pathfinding and unit obedience | Strong | Yes |
| 2 | Lag, desync, drops, no reconnect | Strong | Mostly |
| 3 | Matchmaking with strangers | Strong | Mostly not applicable |
| 4 | Walling | Moderate, divided | Yes |
| 5 | Opening chores (luring, pushing) | Moderate, divided | Yes |
| 6 | Stealing the opponent's food | Moderate, divided | Yes |
| 7 | Tower rushes and early aggression | Moderate | Partly |
| 8 | Very long games and turtling | Moderate | Yes |
| 9 | Learning curve | Strong | Partly |
| 10 | Old interface friction | Moderate | Already mostly solved |
| 11 | Unreadable melee fights | Thin | Yes |
| 12 | Cheating | Thin | Low priority |
| 13 | Paid factions | Thin | Not applicable |

### 1. Pathfinding and unit obedience

- A 2023 Steam thread reports villagers taking long detours and melee units hitting the wrong target [S13].
- Posters say patches fix one case and break another. A moderator in the thread compares the legacy code to Jenga [S13].
- Reviews criticise pathfinding too [S10], [S11].

**Fix.** New code, tested from day one (recommendation 6).

### 2. Lag, desync, drops and no reconnect

- A 2013 HD support thread reached 1,500 comments on crashes, lag that grows during a game, and desync prompts [S14].
- Posters call desyncs common in HD [S15]. Much of the tournament scene stayed on the old version for netcode reasons [S2], [S3].
- In Definitive Edition team games, posters estimate a crash in one of every 10 to 20 games [S16]. Players asked for a reconnect feature [S17].

**Fix.** Server authority helps. Add rejoin and a seat-holding bot (recommendation 7).

### 3. Matchmaking with strangers

- Complaints cover map dodging, boosted teams, premade teams against solo players, and language barriers [S16], [S17].

**Fix.** Mostly not applicable to a private group. The lesson that transfers: map choice and team balance must feel fair (recommendation 4).

### 4. Walling

- Quick-walling feels like an exploit to some and a skill to others. Defenders outnumbered critics in the thread I read [S18].
- A 2026 post argues walls are too cheap and too low a commitment [S19].
- Newcomers who cannot quick-wall lose to early raids [S26].

**Fix.** Write the rules on purpose (recommendation 10).

### 5. Opening chores

- Luring boar and pushing deer are a skill ladder to defenders and a repetitive chore to critics [S21], [S22].
- Posters report that the developers made some herds unpushable about half the time [S21].
- A preview build stopped carcasses spoiling when soldiers or buildings make the kill [S23].

**Fix.** Choose deliberately (recommendation 18).

### 6. Stealing the opponent's food

- Divisive. Critics call it luck-based. Most ladder players in the thread tolerate it [S20].

**Fix.** Map generation: keep starting food safe and put contested herds midway.

### 7. Tower rushes and early aggression

- One critic says the best answer is to copy the rush, which makes it a design problem [S24].
- In *Age of Empires IV* a poster says it flips attacker and defender [S25].
- A player teaching friends says early raids make newcomers quit [S26]. Others in that thread reject changing the game for them.

**Fix.** Soften forward building and offer a truce. Do not delete aggression.

### 8. Very long games and turtling

- Free-for-alls run past two hours on endless safe income [S28].
- Closed maps stalemate [S31].
- A monument countdown made four-a-side games in *Age of Empires IV* a slog [S53].

**Fix.** Tie late income to map control (recommendations 5 and 13).

### 9. Learning curve

- The Definitive Edition is aimed at existing fans, and its tutorial covers only basics [S10].
- Players plateau on build orders and age-up times [S36].
- A stronger player describes carrying a friend who skips the basics [S27].

**Fix.** Drills, handicaps and co-op. The curve is also part of the appeal.

### 10. Old interface friction

- In 2018 a poster listed missing target priority, selection keys, repeat production, command queues and manual reseeding [S2].
- The Definitive Edition fixed most of it [S5], [S10].

**Fix.** Hearthmarch already has most of this.

### 11. Unreadable melee fights

- Formations collapse into brawls that are hard to follow [S10].

**Fix.** Clear silhouettes, team colours and health bars.

### 12. Cheating

- Trainers at launch hurt the original studio's reputation [S9]. Voobly's forum is busy with anti-cheat topics [S40].

**Fix.** Low priority among friends. Lockstep clients hold the full game state, so map hacks are possible in principle.

### 13. Paid factions

- Seen in reviews as "pay to win" and as distrust of the publisher [S6], [S11].

**Fix.** Not applicable.

---

## 3. What makes it competitively deep

For each skill: why the community prizes it, what Hearthmarch has, and a verdict.

- **Keep** means Hearthmarch already supports it.
- **Add** means it is cheap to support.
- **Replace** means deliberately do something different.

### Macro skills

| Skill | Why it is prized | Hearthmarch today | Verdict |
|---|---|---|---|
| Build orders, hall idle time | Over 90 s of idle town-centre time decides a game [S34] | Queues exist | **Keep** manual. Add an idle indicator |
| Hitting age-up times | A scout opening should reach the second age near 10:05 [S36] | Four ages | **Keep** |
| Balancing four resources | Unspent stockpiles are a tracked leak [S34] | Present | **Keep.** Add villager counts per resource |
| Timing attacks | Villager count at each age-up is checked first [S34] | Present | **Keep.** Age Oaths add a scoutable choice |
| Booming | Sheltered seats peak near minute 35 [S33] | Extra halls buildable | **Keep.** Check that stone paces it |
| Scouting | Reviews ask whether a loss was scoutable [S34] | Fog, Outriders | **Keep.** Add an explore order |
| Luring, herding, pushing | Skill ladder or chore [S21], [S22] | No animals | **Replace** (rec 18) |
| Stealing food | Divisive [S20] | Not applicable | **Replace** via map generation |
| Market play | Selling surplus is standard advice [S36] | Planned | **Add** with moving prices |
| Gold-free units | Late games turn on them (BK) | Three exist | **Keep.** Check counter coverage |
| Map control | Finite gold forces players out (BK) | Waystones | **Keep.** Build on it (recs 5, 13) |
| Attention habits | Idle, minimap and rally checks on a rhythm [S32] | Loop exists | **Keep.** Show information only |

### Micro skills

| Skill | Why it is prized | Hearthmarch today | Verdict |
|---|---|---|---|
| Kiting, hit-and-run | Called the archer's role [S37] | Wind-up, then free movement | **Keep** |
| Dodging | Tracking arrows drew criticism [S38] | Real projectiles, Leading Shots | **Keep.** Playtest the timing |
| Splitting against area damage | The mangonel showcase [S3] | Splash, no spacing control | **Add** (rec 9) |
| Patrol, target luring | Named micro tools [S32], [S41] | Not found | **Add** (rec 2) |
| Stances | Hold ground stops chasing bait [S32] | Not found | **Add** (rec 2) |
| Formations | Shipped in 1999 to end the random horde [S9] | Box on move | **Add** line-drag (rec 9) |
| Focus fire, overkill | Stop command saves volleys [S32] | Manual targeting | **Keep** manual |
| Hotkeys, control groups | Advice is split on their weight [S36] | Grid keys, groups | **Keep.** Add jump keys |
| Quick-walling | Divided [S18], [S26] | Walls planned | **Replace** (rec 10) |
| Villager defence | The town bell changed play [S9] | Not found | **Add** (rec 14) |
| High ground | Deal more, take less [S15] | Not found | **Add** later (rec 20) |
| Siege control | Cutting forest ends safety [S30] | Rams, catapults | **Add** attack-ground, late tree-felling |
| Priest micro | Healing, chance conversion (BK) | Healers planned | **Replace** conversion with healing |

### Team skills

| Skill | Why it is prized | Hearthmarch today | Verdict |
|---|---|---|---|
| Flank and pocket roles | Flanks harass at minutes 12 to 18 [S33] | Seat layout unknown | **Add** in map generation (rec 11) |
| Tribute | A team role (BK) | Not found | **Add** with a fee |
| Trade for late gold | Credited for long-game wins [S2] | Waystones | **Replace** with waystones |
| Calls and coordination | Standard in guides [S33], [S16] | Not checked | **Add** (rec 3) |

Two notes on the tables:

- One poster dislikes split micro and calls it not fun [S38]. It is still the classic's showcase moment.
- Pack trains between allied markets could later add a raidable trade line, which is what trade gives the classic's team games (BK).

---

## 4. Quality of life: what is celebrated, what is rejected, and where to draw the line

### Celebrated

| Convenience | Evidence | Hearthmarch |
|---|---|---|
| Farms that reseed themselves | [S10], [S5], [S47] | Farms are permanent |
| Queues for units, research, tasks | [S10], [S11] | Present |
| Queue spread across buildings | [S12] | Present |
| Rally points onto resources | [S12] | Present |
| Idle villager key | [S9], [S12] | Present |
| Idle military key, jump to last event | [S12] | Add |
| Box-select that skips villagers | [S10] | Check |
| Villager counts on the HUD | [S5] | Add |
| Optional auto-scout | [S5] | Add as an explore order |
| Wider zoom | [S5], [S10], [S51] | Check camera range |
| Spectating, overlays, replays | [S41], [S42], [S8] | Add (rec 8) |
| Carcasses that do not spoil | [S23] | If animals are added |
| Line-drag moves, area commands | [S48], [S50] | Add line-drag |

Three details behind the table:

- Self-reseeding farms were PC Gamer's favourite change [S10]. Even a poster who opposes automation says they like it [S47].
- [S12] is the feature list of the first game's Definitive Edition. It shows what the series' own developers treat as a baseline.
- *Zero-K*'s designers argue that line moves make each click more expressive, so players do more with their attention instead of clicking less [S48].

### Rejected or contested

| Automation | Evidence | Reading |
|---|---|---|
| Auto-queue for villagers | [S46], [S47] | The clearest line the community draws |
| Automatic herd pushing | [S21] | Contested |
| Assistant that runs the economy | [S49], [S65] | No evidence it retains players |
| No economy at all | [S63], [S64] | A warning, weakly supported |
| Projectiles that cannot miss | [S38] | Removes a prized skill |
| Slower, heavier attack timing | [S37] | Removes a prized skill |

Details:

- **Auto-queue.** Most replies in an *Age of Empires IV* thread opposed it as an attack on attention management [S47]. In the *Retold* thread most accepted it only with a penalty, a delay or a ranked ban [S46].
- **Economy assistant.** *Stormgate* shipped one as an on-ramp [S49]. The game still struggled, and its chief executive blames an undercooked launch [S65].
- **No economy.** *Battle Aces* removed workers and build orders [S63]. It was cancelled after weak test results [S64]. Many other factors applied, so treat this as a hint only.

### Recommendation: where to draw the line

**Automate the hands, never the head, and never the reminder.**

Three tests, in order:

1. **Decision or execution?** If the player has already decided and the game only repeats clicks, automate it. Examples: rallying onto a resource, shift-queues, villagers resuming work after building a drop-off, formation spacing.
2. **Would perfect play ever differ?** This is *Zero-K*'s test [S48]. If the automated behaviour is always what a perfect player would do, the interface should do it. If a skilled player would sometimes choose otherwise (when to stop making villagers, whom to shoot, when to retreat), keep it manual.
3. **Is it attention?** Remembering to keep the hall busy is the skill the community defends hardest [S46], [S47]. Show the lapse with an idle indicator. Do not fill it.

Applied to Hearthmarch:

| Tier | Features |
|---|---|
| **Always on** | Queues, rally onto resources, permanent farms, attack-move, patrol, stances, line-drag, explore order, all information displays, jump keys, select-by-type |
| **Lobby option, shown to all** | Steward assists, truce timer, handicaps |
| **Never in standard rules** | Repeat-forever production, automatic houses, automatic age-up, automatic kiting or dodging, automatic villager rebalancing |

**Steward assists.** Per-player toggles for less experienced friends. The hall keeps training villagers up to a target, and houses are placed when the cap is near. Each assist carries a small delay so manual play stays better. That is the compromise most often proposed in the *Retold* thread [S46]. The lobby and scoreboard show who is using them. This treats automation as a visible handicap, which suits a group of mixed skill [S27], [S35].

---

## 5. Mechanics from other strategy games worth borrowing

Each entry gives the source idea, why players enjoy it, the risk, and the fit. Working names are original.

### Age Oaths

- **Source idea.** Advancing an age by constructing a special building that carries a choice of bonus (*Age of Empires IV*). Villager production continues meanwhile.
- **Why players enjoy it.** A veteran reviewer singled it out: a strategic choice at every age, and no stalled economy [S52].
- **Risk.** One option becomes the only pick.
- **Fit.** Already planned. Build the Oath as a visible monument so it can be scouted and raided.

### Concord victory

- **Source idea.** Holding neutral sites starts a public countdown to victory (*Age of Empires IV*).
- **Why players enjoy it.** It encourages aggression and counters turtling. The reviewer calls it divisive but likes it [S52]. *Northgard*'s designers say several victory paths force players to adapt [S57].
- **Risk.** A countdown that is too short ends games before armies can cross the map.
- **Fit.** Excellent. Waystones already exist.

### Edicts

- **Source idea.** Faction powers on a cooldown (*Age of Mythology: Retold*).
- **Why players enjoy it.** The developers found that one-use powers were hoarded and rarely fired. Reuse turns them into regular big moments [S54]. A reviewer was unsure whether reuse is more strategic [S55].
- **Risk.** A win button that skips counterplay.
- **Fit.** One modest, telegraphed Edict per faction.

### Hearthlight

- **Source idea.** Territory that shapes where you build (*Northgard* [S57]; *Rise of Nations* and *0 A.D.* from BK). *Northgard*'s rising cost per zone made direct rushes impossible and opened other ways to win [S57]. A forum poster proposed slower construction far from a town centre [S24].
- **Why players enjoy it.** Bases feel like places, and forward bases must be earned.
- **Risk.** Hard limits kill forward aggression, which some players defend as a legitimate strategy [S24].
- **Fit.** A soft version. Halls and held waystones project a radius, and military buildings outside it build slowly.

### Homeward Horn

- **Source idea.** A retreat order that sends units home fast and mostly alive (*Company of Heroes*).
- **Why players enjoy it.** Surviving squads build attachment. The essayist calls the result a storytelling machine, and admits he first thought the mechanic too risky [S56].
- **Risk.** Kills become rare and fights never resolve.
- **Fit.** Good with existing veterancy. Routing units should take extra damage.

### Thickets and ridgelines

- **Source idea.** Cover and directional terrain (*Company of Heroes*), concealing forest (*Age of Empires IV*, BK) and the classic's high ground [S15].
- **Why players enjoy it.** Physical objects make every move order a judgement about geometry that reads at a glance [S56].
- **Risk.** Hidden units frustrate. Height complicates pathing.
- **Fit.** Tile flags, not true height. Outriders reveal thickets.

### Living crossings

- **Source idea.** Bridges that can be destroyed and repaired, and terrain that changes during the match (*Company of Heroes*) [S56]. The classic's forest map has the same appeal: siege cuts a new path through the trees [S30].
- **Why players enjoy it.** The map stays alive, and one map yields different games.
- **Risk.** Pathing cost, and stalemates when every crossing is cut.
- **Fit.** Felling already opens paths. Buildable sky-bridges suit the space map.

### Brigand camps

- **Source idea.** Neutral guarded camps (*Warcraft III*).
- **Why players enjoy it.** They pace expansion and add early risk and reward [S58].
- **Risk.** The same essay warns of frustration, extra multitasking, and camps that become speed bumps once armies grow [S58].
- **Fit.** Use sparingly: one weak guard on each outer waystone in the opening minutes.

### Omens

- **Source idea.** Co-op against the computer with rule modifiers (*StarCraft II*).
- **Why players enjoy it.** The developers say co-op reduced ladder anxiety and drew players of every skill. They wish it had launched earlier [S61]. Modifiers were the answer to repetition [S60].
- **Risk.** Appetite for content.
- **Fit.** Rule flags are cheap in a deterministic simulation.

### Last Hearth

- **Source idea.** Colony defence against escalating hordes (*They Are Billions*).
- **Why players enjoy it.** It rewards the turtling that competitive play punishes. Hordes that test walls like water create dread [S62].
- **Risk.** Needs walls, gates and a wave director.
- **Fit.** A later co-op mode, after walls ship.

### Keepfall

- **Source idea.** The classic's best-known custom scenario: fortresses that spawn units for free, kills that advance your age, and victory by razing the last enemy castle [S43].
- **Why players enjoy it.** Pure fighting in a short session. It is a fixture of the Voobly forum [S40] and of the official party list [S45].
- **Risk.** Balance across factions. Posters blame unstable modded lobbies for the decline of such scenarios in the Definitive Edition [S44], so build it in.
- **Fit.** Welcome per the project brief. Needs unique units to shine.

### Reach tools

- **Source idea.** Line-drag moves, area commands, select-by-type and wide zoom (*Supreme Commander*, *Beyond All Reason*, *Zero-K*) [S48], [S50], [S51].
- **Why players enjoy it.** Less fighting the interface. Each click carries more intent [S48].
- **Risk.** Easier splitting weakens area damage, so siege needs retuning [S48].
- **Fit.** Line-drag and select-by-type first.

### Couched charge and set spears

- **Source idea.** A cavalry charge bonus, and a spear counter while holding ground (*Age of Empires IV*) [S52].
- **Why players enjoy it.** Positioning skill for units that otherwise just attack-move.
- **Risk.** More rules to learn.
- **Fit.** Later. Needs the hold stance first.

### Crownwork

- **Source idea.** A late monument that grants a passive bonus (*Age of Mythology: Retold*). The remake changed its monument from a win condition to a buff [S55].
- **Why players enjoy it.** A reviewer found the buff version less stressful and still strategically demanding [S55].
- **Risk.** The countdown version produced slogs in four-a-side games of *Age of Empires IV* [S53].
- **Fit.** Only if a late gold sink is needed. Never a timer win.

### Regent

- **Source idea.** An ally or bot takes over a player who drops (BK, from *Warcraft III* and *StarCraft II* team games).
- **Why players enjoy it.** One disconnect does not ruin a 40-minute game for eight people.
- **Risk.** A bot that plays the seat badly annoys its allies. Let the team choose between the bot and shared control.
- **Fit.** High value. Bots already play by player rules.

### Considered and not recommended

- **Pre-match decks or unlock trees** (*Age of Empires III*, *Battle Aces*). See section 7.
- **Hero units with items** (*Warcraft III*). They change the genre feel and add multitasking [S58].
- **Capturing buildings instead of razing them** (*0 A.D.*) [S67]. Interesting, with no evidence of demand from this audience.
- **A replayable map-conquest campaign** (*Rise of Nations*). Its team rated it a central selling point [S59]. Too large for now.

---

## 6. Prioritised recommendations for Hearthmarch

- **Impact** is expected player impact: H, M or L.
- **Effort** is implementation effort: S (days), M (a week or two), L (longer).
- The best impact for effort comes first.
- Every item ends with how it preserves competitive depth.

### 1. Economy and production at a glance

**[QoL]** · Impact H · Effort S

- Show villagers on each resource and the idle count.
- Pulse a marker on any hall or military building that sits idle while its unit is affordable.
- Add a production strip listing everything being trained or researched, with click-to-jump.
- Add keys: idle military, jump to last alert, cycle halls, select all buildings of a type. Double-click selects the same type on screen.

*Depth:* this shows what strong players already track by habit [S32], [S34]. Acting on it stays manual.

### 2. Stances, patrol and hold

**[Core feel]** · Impact H · Effort S to M

- Three stances: aggressive (chase), defensive (chase on a leash, then return), hold (never move, shoot in range).
- A patrol order that attack-moves between points.

*Depth:* these are the verbs the classic's micro is written in [S32], [S41]. They add skill, including the defence against being baited.

### 3. Team kit

**[Multiplayer/social]** · Impact H · Effort S

- Minimap pings of three kinds: attack here, defend here, look here.
- Team chat and all chat.
- A dozen original numbered shouts with short lines.
- Tribute between allies, with a fee.

*Depth:* coordination becomes a skill. Guides treat calls between flank and pocket as standard [S33], and silent teams are a top complaint [S16].

### 4. Fair lobbies

**[Multiplayer/social]** · Impact H · Effort S to M

- A house rating updated after each game, and a button that shuffles teams to balance it.
- A per-player handicap visible to all.
- A map vote with one veto each.
- Optional hidden factions and masked names for free-for-alls. The community patch's hidden-civilisation option was welcomed [S41].

*Depth:* match rules are untouched, and closer games are more competitive. Hosting guides say self-picked teams produce one-sided games [S35].

### 5. Concord victory, pacing and start options

**[New mechanic]** · Impact H · Effort S to M

- **Concord.** When one team holds two thirds of the waystones, a public countdown of six to eight minutes starts. It resets when the hold is broken.
- **Sundown.** An optional time cap with a score tiebreak.
- **Truce timer.** No damage between players for the first N minutes, for mixed-skill nights [S26].
- **Start variants.** Established (begin in the Banner Age with a running village), Wanderers (no hall, scattered villagers), Crownfall (lose your monarch and you are out).

*Depth:* map control becomes a way to win, and turtling is punished [S52], [S28]. The countdown must be long enough to answer from across the map.

### 6. Responsiveness and pathing as a tested pillar

**[Core feel]** · Impact H · Effort M

This is the single most important quality bar. Pathfinding is the classic's most-cited gameplay complaint [S13]. The original's team noted that reviewers noticed its improved pathfinding [S9].

- Add deterministic regression tests. A villager's round trip stays near the shortest path. A melee unit ordered onto a target attacks that target. Forty units pass a two-tile gap in bounded time. No unit is stuck beyond N ticks.
- Run them in CI beside the benchmark.
- Set a latency budget: instant local acknowledgement (sound, marker, unit turns), and simulation response within about three ticks on a good link.

*Depth:* skill stays in decisions and control, not in wrestling units [S48].

### 7. Rejoin, Regent, pause and autosave

**[Multiplayer/social]** · Impact H · Effort M

- On a disconnect, a same-rules bot holds the seat within ten seconds, or allies get shared control.
- The player rejoins from a snapshot plus the command log.
- Pause by vote, with a limit.
- A server autosave every few minutes.

*Depth:* nothing is lost. Long team games stop being hostage to one connection [S14], [S16], [S17].

### 8. Battle Ledger, replays and spectators

**[Multiplayer/social]** · Impact H · Effort M

- **Ledger (S).** Timelines of villagers, army value, resources gathered and unspent, hall idle time, age-up times, kills and losses.
- **Replays (S to M).** The lockstep command log is already a replay. Add speed control and full vision.
- **Spectators (M).** Observers with an overlay. Eliminated players watch with their team's vision.

*Depth:* raises it. Replay review is how players improve, and stronger players reviewing a weaker player's game is called effective coaching [S34], [S35].

### 9. Line-drag formations, spacing toggle, attack-ground

**[Core feel]** · Impact H · Effort M

- Right-drag draws a line and units spread along it.
- A key toggles tight and loose spacing.
- Catapults can target ground.

*Depth:* splitting moves from click speed to timing and positioning. Retune catapult splash and shot speed afterwards, because easier splitting weakens area damage [S48].

### 10. Walls and gates with explicit rules

**[Core feel]** · Impact H · Effort M

- Palisade, stone wall and gate, with drag placement.
- A foundation does not block movement until about 30% built, or is fragile until complete. Both were community proposals [S18].
- Walls cost enough to be a commitment and are durable in return [S19].
- Map generation sets how easy each archetype is to wall, by how far woodlines sit from the hall [S19].
- Optional **hasty barricade**: a villager ability with limited charges that raises a short-lived one-tile barrier.

*Depth:* reaction defence survives as an explicit, limited resource. The exploit feel goes.

### 11. Marchwood hybrid map with flank and pocket seats

**[Core feel]** · Impact H · Effort M

- Seat each team in an arc: two exposed flanks, two sheltered pockets.
- Ring pockets with forest and one or two trails. Leave the centre open, with waystones.
- Felling opens paths. Catapults fell trees in the Crown Age.

*Depth:* one match exercises both archetypes and creates the role split that team guides describe [S33]. The project brief asks for this hybrid.

### 12. Age Oaths

**[New mechanic]** · Impact H · Effort M

- At each age-up choose one of two Oaths, built by villagers as a monument. More builders finish it faster.
- The hall keeps training villagers meanwhile.
- The monument is visible, so scouting reveals the choice and raids can delay it.

*Depth:* adds a scouting read and a timing decision [S52]. Aim for each option to be picked at least 30% of the time.

### 13. Hearthlight

**[New mechanic]** · Impact M to H · Effort S to M

- Halls and held waystones project a radius.
- Military and defensive buildings outside it build at half speed. Nothing is forbidden.

*Depth:* forward play survives and becomes scoutable and contestable. Taking the waystone is the permit, and losing it slows the forward base [S24], [S57].

### 14. Shelter and alarm

**[Core feel]** · Impact M to H · Effort M

- Villagers shelter in halls and Watchtowers and add to their fire.
- **Raise the Alarm** sends nearby villagers to shelter. **All clear** returns each to its previous job.

*Depth:* raids still cost gathering time, and the raider can switch targets. The defender decides when to ring [S9], [S26].

### 15. Drills

**[Bots/campaign]** · Impact H · Effort M

Six short scored challenges with three medal tiers:

- Reach the Banner Age by a target time.
- Keep the hall busy for six minutes.
- Kite ten Militia with six Archers.
- Hold against an early raid.
- Split against Catapults.
- Boom to sixty villagers.

*Depth:* an on-ramp that leaves the ceiling alone. Newcomer advocates asked for this kind of fundamentals teaching [S26], and improving players already drill build orders [S36].

### 16. Co-op nights

**[Bots/campaign]** · Impact H · Effort M

- **Omens.** Rule flags such as reduced vision, richer harvests, periodic neutral raids and lean winters.
- **Bot personalities.** Rusher, boomer, turtle, waystone hunter.
- Allied bots obey pings.

*Depth:* competitive rules are untouched. Co-op is the genre's proven on-ramp [S61], and it is the advice given to mixed-skill friends [S27].

### 17. Keepfall

**[New mechanic]** · Impact M to H · Effort M

- No economy. Each player's keeps muster a faction unit every eight to ten seconds, up to a cap.
- Kills advance your age. Razing enemy keeps grants builders.
- Losing the last keep eliminates you.

*Depth:* isolates army control and positioning in a 15 to 25 minute game [S43].

### 18. The hunt, made explicit

**[Core feel]** · Impact M · Effort M

- Stray flocks reward scouting and follow whoever claims them.
- Big game must be baited or shot. Carcasses do not spoil [S23].
- A **drive** order lets a rider move a wild herd toward a drop-off.
- Starting food is guaranteed in sight of the hall. Extra herds sit midway between players.

*Depth:* keeps the real decision, which is how to spend the scout's time, and drops the fiddly bumping [S21], [S22], [S48].

### 19. Faction identity

**[New mechanic]** · Impact M to H · Effort M to L

- One unique unit, one Edict and one **Pact bonus** shared with allies, per faction.

*Depth:* variety on a shared roster is what players love [S3], [S7]. A recent classic-style RTS was praised for asymmetric factions on a familiar base [S66]. Keep Edicts small and telegraphed [S54].

### 20. Thickets and ridgelines

**[New mechanic]** · Impact M · Effort M

- Thicket tiles hide units from enemies who are not adjacent. Outriders and waystones reveal them.
- Ridgeline tiles add range or vision.

*Depth:* positioning matters more, and scouting is the counter [S56].

### 21. Homeward Horn and named veterans

**[New mechanic]** · Impact M · Effort S to M

- A retreat order sends selected units home at speed, unable to attack and taking extra damage.
- Top-rank veterans get a generated name, shown in the Ledger.

*Depth:* retreat timing becomes a skill, and it softens the snowball from one lost fight [S56].

### 22. The Sundered Sky (space map)

**[New mechanic]** · Impact M to H · Effort M

No source I read covers a space variant of a medieval RTS. These ideas extend the evidence about map identity, contested objectives and changing terrain, and use what the engine already has.

- **Islands in the void** joined by narrow causeways: chokepoints between open plateaus. This is the hybrid map in another skin.
- **Star-fall.** Every few minutes a meteor lands at an announced neutral spot and leaves ore to fight over.
- **Sky-bridges.** Villagers build or cut bridges at marked anchors, which moves the chokepoints [S56].
- **Low gravity.** Lobbed shots fly slower and farther, so there is more dodging. This is possible because projectiles are simulated.
- **Eclipse.** Periodic darkness reduces vision.
- **Edge play (optional).** A catapult hit near an edge shoves units into the void.

*Depth:* keep it symmetrical and optional, so novelty does not cost readability.

---

## 7. Things to avoid

1. **Automating decisions in standard rules.** Auto-queue is the convenience the community most consistently resists [S46], [S47].
2. **Shrinking the economy.** It is what players love most [S3], [S34]. The one recent game that removed it was cancelled, though for unclear reasons [S63], [S64].
3. **Projectiles that cannot miss, or sluggish attack timing.** Both remove prized skills [S37], [S38].
4. **Hidden-rule tricks as core skill tests.** Foundation blocking and herd bumping read as exploits to many [S18], [S21]. Make a technique an explicit command or leave it out [S48].
5. **Timer victories that reward hiding, and safe endless income.** Monument countdowns produced slogs [S53]. Endless base income produced two-hour free-for-alls [S28]. Hearthmarch's permanent farms are endless food, so late gold must stay tied to contested waystones.
6. **Hard bans on forward building.** Players defend aggression as part of the game [S24]. Prefer soft costs.
7. **Many half-finished modes.** *Stormgate*'s chief executive says the lesson was to ship fewer, polished modes [S65]. The classic's own team cut a long wish list to a focused core [S9]. *StarCraft II*'s team regrets expensive features with little use [S61]. *Rise of Nations* prototyped a dozen wild ideas and kept only what played well [S59].
8. **Pre-match unlocks, decks or paid factions.** They split a friend group by ownership, and they drew "pay to win" complaints [S11].
9. **Separate rosters per faction, or many factions early.** The remake of a sister game had to lower one faction's barrier to entry [S54].
10. **Dice in combat**, such as accuracy rolls or chance-based conversion (BK, thin). Keep outcomes deterministic and dodging physical.
11. **Large population caps for eight players on ordinary machines.** Lag that grows with game length was a signature HD complaint [S14]. Players also dislike small caps [S52]. Scale the cap with player count and measure on the weakest machine.
12. **Neutral camps as a constant chore** [S58].
13. **Ranked ladders, matchmaking and anti-cheat for strangers.** The problems in [S16] and [S17] come from strangers. A house rating is enough.
14. **Borrowed names, voice lines or numbers.** Shouts, units, technologies and maps must be original.

---

## 8. Open questions to settle by playtesting with the friends

1. **Game length.** How long should a standard four-a-side game last? Do they want hour-long forest epics as an option?
2. **Concord.** On by default in free-for-alls? In team games? Which threshold and countdown feel fair?
3. **Hearthlight.** Half-speed building, a milder penalty, or none?
4. **Walls.** How cheap and how fast? Is the hasty barricade fun, or does it stall raids?
5. **Dodging.** When should Leading Shots arrive? Is archer kiting too strong against cavalry before it?
6. **The hunt.** Does it add decisions to the Hearth Age, or chores? Test with and without.
7. **Permanent farms.** Does wood pile up late? Does endless food make late games stale?
8. **Steward assists.** Do weaker friends want them, and do stronger friends accept them as fair?
9. **Mixed skill.** Handicap sliders, uneven teams, or assists: which do they prefer?
10. **Population cap.** What holds a steady frame rate on the weakest machine with eight players?
11. **Age Oaths.** Are both options picked? Is scouting the monument rewarding?
12. **Veterancy and the Horn.** Does veterancy snowball? Does retreat make fights indecisive?
13. **Bots.** Which difficulty is fun? Do they want bots as allies to fill seats?
14. **Free-for-all information.** Should scores and names be hidden to curb ganging up on the leader?
15. **Sundered Sky.** Are low gravity and edge shoves delightful or annoying after three games?

---

## 9. Sources

### Could not be accessed

- **Voobly.** The home page and two individual forum threads refused automated access. Only the forum index and the game's forum landing page were readable, as stored copies.
- **Reddit (r/aoe2).** Blocked. I did not use mirror sites.
- **Esports Insider** article on *Stormgate*. The request was refused.

### The classic: why it is loved

- [S1] Official forum, "Why People Love AoE 2": https://forums.ageofempires.com/t/why-people-love-aoe-2/110951
- [S2] Steam HD discussion on why the game is so popular (Feb 2018): https://steamcommunity.com/app/221380/discussions/0/2860219962094325006
- [S3] Vice, "An Unsolved Game": https://www.vice.com/en/article/an-unsolved-game-age-of-empires-ii-still-breeds-obsession-17-years-later/
- [S4] Steam DE discussion on popularity against *Age of Empires IV* (May 2022): https://steamcommunity.com/app/813780/discussions/0/5135803832908677358
- [S5] Steam DE top-rated reviews (first ten shown): https://steamcommunity.com/app/813780/reviews/?browsefilter=toprated&snr=1_5_100010_
- [S6] Steam HD top-rated reviews (first ten shown): https://steamcommunity.com/app/221380/reviews/?browsefilter=toprated
- [S7] Retroware, "The Timeless Design of Age of Empires 2": https://articles.retroware.com/2021/07/03/the-timeless-design-of-age-of-empires-2/
- [S8] Uppercut, "The Fans Who Kept Age of Empires 2 Alive": https://uppercutcrit.com/?p=2439
- [S9] Game Developer, postmortem of the original game: https://gamedeveloper.com/design/postmortem-ensemble-studio-s-age-of-empires-ii-age-of-kings
- [S10] PC Gamer, Definitive Edition review: https://www.pcgamer.com/age-of-empires-2-definitive-edition-review/
- [S11] Wikipedia, Definitive Edition: https://en.wikipedia.org/wiki/Age_of_Empires_II:_Definitive_Edition
- [S12] Official site, feature list of the first game's Definitive Edition: https://www.ageofempires.com/news/whats-new-age-empires-definitive-edition-2/

### The classic: frustrations

- [S13] Steam DE discussion on pathing (Aug 2023): https://steamcommunity.com/app/813780/discussions/0/6490302633982625055
- [S14] Steam HD support thread, "Multiplayer Issues" (Apr 2013): https://steamcommunity.com/app/221380/discussions/2/828935361235943414
- [S15] Steam HD discussion, "What's so bad about this game?" (Oct 2017): https://steamcommunity.com/app/221380/discussions/0/2381701715722451050
- [S16] Official forum on ranked team games (Jul 2021): https://forums.ageofempires.com/t/de-is-a-complete-joke-regarding-teamgames/138272
- [S17] Official forum, "The Alt+F4 Multiplayer Problem" (Aug 2020): https://forums.ageofempires.com/t/the-alt-f4-multiplayer-problem/95086
- [S18] Official forum on quick-walling: https://forums.ageofempires.com/t/what-can-we-do-about-the-quick-wall-mechanic/216063
- [S19] Official forum on walls (Sep to Oct 2026, one author): https://forums.ageofempires.com/t/why-we-need-to-talk-about-walls-again/289953
- [S20] Official forum on stealing food: https://forums.ageofempires.com/t/to-make-the-game-more-competitive-laming-should-be-adjusted-removed/130796
- [S21] Official forum on deer luring (May 2025): https://forums.ageofempires.com/t/deer-luring/275193
- [S22] Official forum on boar hunting: https://forums.ageofempires.com/t/is-boar-hunt-a-good-feature-of-aoe-2-early-game-or-not/173398
- [S23] PCGamesN on the carcass change: https://www.pcgamesn.com/age-of-empires-ii-definitive-edition/boar-update
- [S24] Official forum on tower rushes (Apr 2021): https://forums.ageofempires.com/t/tower-rushes-currently-arent-good-for-gameplay/125463
- [S25] Official forum on tower rushes in *Age of Empires IV* (Jun 2022): https://forums.ageofempires.com/t/why-is-the-tower-rush-so-irritating/206481
- [S26] Official forum on aggression and newcomers (Jul 2023): https://forums.ageofempires.com/t/agressive-play-might-be-fun-for-pros-but-its-turning-away-newcomers/234768
- [S27] Official forum on playing with a lower-skilled friend (Apr 2023): https://forums.ageofempires.com/t/advice-on-dealing-with-frustration-when-playing-with-my-low-skilled-friend/229178
- [S28] Official forum, appeal from the free-for-all community (Feb 2021): https://forums.ageofempires.com/t/an-appeal-from-the-ffa-community/116296
- [S29] Official forum, "In defence of the dark age" (Sep 2025): https://forums.ageofempires.com/t/in-defence-of-the-dark-age/279817
- [S30] Official forum on the forest map (Apr 2023): https://forums.ageofempires.com/t/did-you-feel-secure-and-safe-when-playing-in-black-forest/228032
- [S31] Official forum on closed maps in *Age of Empires IV* (May 2022): https://forums.ageofempires.com/t/black-forest-boulder-bay-archipelago-are-some-of-the-best-maps-for-this-game-change-my-mind/204660

### The classic: competitive skills

- [S32] AoEZone, "AoC Mastery" (2011): https://aoezone.net/threads/aoc-mastery.63956/
- [S33] GuildOrder, team game positioning: https://guildorder.com/games/aoe2/guides/team-game-positioning
- [S34] GuildOrder, replay review framework: https://guildorder.com/games/aoe2/wiki/replay-review-framework
- [S35] GuildOrder, lobby hosting and community play: https://guildorder.com/games/aoe2/wiki/lobby-hosting-and-community-play
- [S36] Steam DE discussion, "How do I improve?" (Jun 2020): https://steamcommunity.com/app/813780/discussions/0/2441462402303776869
- [S37] Official forum on archer attack delay: https://forums.ageofempires.com/t/foot-archers-increase-frame-delay-hear-me-out/106104
- [S38] Official forum on micro in *Age of Empires IV* (Feb 2022): https://forums.ageofempires.com/t/aoe4-lacks-micro-compared-to-aoe2/196812

### Voobly and custom scenarios

- [S39] Voobly forum index (stored copy): https://www.voobly.com/forum
- [S40] Voobly, forum landing page for the game (stored copy): https://www.voobly.com/games/view/Age-of-Empires-II-The-Conquerors/Forum
- [S41] AoEZone, community patch improvements on Voobly: https://www.aoezone.net/threads/userpatch-improvements-for-aoc-on-voobly.98297/
- [S42] AoEZone, spectator dashboard and overlay (May 2015): https://www.aoezone.net/threads/showcase-spectator-dashboard-spectator-overlay.110792/
- [S43] Series wiki, the auto-spawn battle scenario: https://ageofempires.fandom.com/wiki/Castle_Blood_Automatic
- [S44] Official forum on blood-style scenarios: https://forums.ageofempires.com/t/does-anyone-play-castle-blood-type-scenarios-anymore/79759
- [S45] Official site, custom scenarios to play with friends (Apr 2024): https://ageofempires.com/news/play-these-custom-scenarios-with-all-your-friends-in-aoe-ii-de

### Automation and interface

- [S46] Official forum on auto-queue in *Age of Mythology: Retold* (Jul 2024): https://forums.ageofempires.com/t/queueing-villagers-is-indeed-a-skill-and-auto-queueing-should-not-be-in-game/256515
- [S47] Official forum on auto-queue in *Age of Empires IV* (Jan 2022): https://forums.ageofempires.com/t/ive-changed-my-mind-about-auto-queue/194515
- [S48] Zero-K wiki, "Fight your opponent, not the UI": https://zero-k.info/mediawiki/Cold_Takes/3_-_Fight_your_opponent,_not_the_UI
- [S49] PC Gamer on *Stormgate*'s skill floor: https://pcgamer.com/games/rts/stormgate-developers-say-they-want-to-lower-the-rts-skill-floor-not-the-skill-ceiling-its-okay-to-be-a-high-skill-game
- [S50] Beyond All Reason, tips for players of similar games: https://beyondallreason.info/news/tips-for-supreme-commander-total-planetary-annihilation-players-to-quickly-grasp-bar-gameplay
- [S51] PC Gamer, five lessons from *Supreme Commander 2*: https://www.pcgamer.com/5-lessons-starcraft-2-could-learn-from-supcom-2

### Other strategy games

- [S52] Official forum, a veteran's review of *Age of Empires IV*: https://forums.ageofempires.com/t/an-aoe-veterans-review-45hrs-equal-parts-awesome-let-down/181667
- [S53] Official forum on four-a-side games in *Age of Empires IV* (Feb 2022): https://forums.ageofempires.com/t/this-is-the-state-of-4v4s-atm/196676
- [S54] Xbox Wire on *Age of Mythology: Retold*: https://news.xbox.com/en-us/2024/08/20/beyond-a-remake-how-age-of-mythology-retold-revives-and-retools-a-beloved-classic/
- [S55] PC Gamer, *Age of Mythology: Retold* review: https://pcgamer.com/games/rts/age-of-mythology-retold-review
- [S56] Game Developer, "On Company of Heroes": https://gamedeveloper.com/design/on-company-of-heroes
- [S57] Game Developer on *Northgard*'s victory states: https://gamedeveloper.com/design/crafting-the-multiple-victory-states-of-the-rts-i-northgard-i-
- [S58] Game Developer on neutral camps in multiplayer: https://gamedeveloper.com/design/you-re-creepin-me-out-some-thoughts-about-creep-camps-in-rts-multiplayer
- [S59] Game Developer, *Rise of Nations* postmortem: https://www.gamedeveloper.com/game-platforms/postmortem-big-huge-games-i-rise-of-nations-i-
- [S60] Kotaku on *StarCraft II* co-op: https://kotaku.com/co-op-is-quietly-the-best-thing-in-starcraft-ii-1775761958
- [S61] Screen Rant, *StarCraft II* tenth-anniversary developer interview: https://screenrant.com/starcraft-2-developer-interview-10th-anniversary/
- [S62] PC Gamer on *They Are Billions*: https://www.pcgamer.com/they-are-billions-is-an-rts-thats-all-about-defense
- [S63] PC Gamer, *Battle Aces* preview: https://www.pcgamer.com/games/rts/battle-aces-deckbuilding-rts-hands-on-preview/
- [S64] Worthplaying on the *Battle Aces* cancellation (May 2025): https://worthplaying.com/article/2025/5/24/news/146179-battle-aces-early-testing-disappoints-no-longer-in-development
- [S65] PCGamesN on *Stormgate*: https://www.pcgamesn.com/stormgate/potential-recovery
- [S66] PC Gamer, *Tempest Rising* review: https://www.pcgamer.com/games/strategy/tempest-rising-review
- [S67] Wikibooks, *0 A.D.* feature history: https://en.wikibooks.org/wiki/0_A.D./Printable_version
